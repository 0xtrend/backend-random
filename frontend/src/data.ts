import { createPublicClient, http, parseAbi, parseAbiItem, type Address, type Hex } from "viem";

export const RPC = import.meta.env.VITE_RPC_URL || "https://rpc.elysium.kinetiq.xyz";
export const TREASURY = (import.meta.env.VITE_TREASURY_ADDRESS || undefined) as Address | undefined;
export const TOKEN = (import.meta.env.VITE_TOKEN_ADDRESS || undefined) as Address | undefined;
export const POOL_ID = (import.meta.env.VITE_POOL_ID || undefined) as Hex | undefined;
export const PRIZE_POOL = (import.meta.env.VITE_PRIZE_POOL_ADDRESS || "0xD7155ce9fa3f483E9C617074264Ec563864e88c2") as Address;
export const FEE_SPLITTER = (import.meta.env.VITE_FEE_SPLITTER_ADDRESS || "0xff0193861B40A4cD05212F698B67A76637944373") as Address;
export const HOOK: Address = "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec"; // Montra launch hook
export const EXPLORER = "https://elysium.kinetiq.xyz/explorer";
const BLOCK_SECONDS = 0.1;
const WINDOW = 9_000n; // RPC caps getLogs ranges at ~10k blocks (~15 min)

export const client = createPublicClient({ transport: http(RPC) });

const treasuryAbi = parseAbi([
  "function totalHypeReceived() view returns (uint256)",
  "function paused() view returns (bool)",
  "function spentToday() view returns (uint256)",
  "function dailyHypeLimit() view returns (uint256)",
  "function maxHypePerCall() view returns (uint256)",
  "function totalBurned(address) view returns (uint256)",
]);
const hookAbi = parseAbi([
  "function pendingCreator(bytes32) view returns (uint256)",
  "function currentBuyFeeRate(bytes32) view returns (uint24)",
]);
const treasuryEvents = [
  parseAbiItem("event HypeReceived(address indexed from, uint256 amount)"),
  parseAbiItem("event Executed(address indexed target, bytes4 indexed selector, uint256 value, bytes result)"),
  parseAbiItem("event Burned(address indexed token, uint256 amount)"),
  parseAbiItem("event Withdrawn(address indexed token, address indexed to, uint256 amount)"),
];

const prizeAbi = parseAbi([
  "function available() view returns (uint256)",
  "function totalPaid() view returns (uint256)",
  "function roundsPaid() view returns (uint256)",
]);
const roundPaidEvt = parseAbiItem("event RoundPaid(uint256 indexed roundId, uint256 pot, address[3] winners, uint256[3] amounts, bytes32 resultsHash)");
export type Round = { roundId: bigint; pot: bigint; winners: readonly Address[]; amounts: readonly bigint[]; tx: Hex };

export type Activity = { kind: string; amount?: bigint; tx: Hex; block: bigint };

export type Data = {
  block: bigint;
  network: { hookHype: bigint; txCount: number; poolCount: number; windowMin: number; recent: Activity[] };
  treasury?: { hype: bigint; received: bigint; paused: boolean; spent: bigint; daily: bigint; perCall: bigint; burned?: bigint; activity: Activity[] };
  pool?: { pending: bigint; feePips: number };
  prize?: { available: bigint; paid: bigint; rounds: bigint; recent: Round[] };
};

export const ago = (head: bigint, b: bigint) => {
  const s = Number(head - b) * BLOCK_SECONDS;
  if (s < 60) return `${Math.max(1, Math.round(s))}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
};

export async function load(): Promise<Data> {
  const block = await client.getBlockNumber();
  const from = block > WINDOW ? block - WINDOW : 0n;

  const [hookHype, hookLogs] = await Promise.all([
    client.getBalance({ address: HOOK }),
    client.getLogs({ address: HOOK, fromBlock: from, toBlock: block }).catch(() => []),
  ]);
  const txs = new Map<Hex, bigint>();
  const pools = new Set<string>();
  for (const l of hookLogs) {
    if (l.transactionHash) txs.set(l.transactionHash, l.blockNumber!);
    if (l.topics[1]) pools.add(l.topics[1]);
  }
  const recent: Activity[] = [...txs.entries()]
    .sort((a, b) => Number(b[1] - a[1]))
    .slice(0, 6)
    .map(([tx, b]) => ({ kind: "Montra trade", tx, block: b }));

  const d: Data = {
    block,
    network: { hookHype, txCount: txs.size, poolCount: pools.size, windowMin: Math.round((Number(WINDOW) * BLOCK_SECONDS) / 60), recent },
  };

  if (TREASURY) {
    const t = { address: TREASURY, abi: treasuryAbi } as const;
    const [hype, received, paused, spent, daily, perCall, logs] = await Promise.all([
      client.getBalance({ address: TREASURY }),
      client.readContract({ ...t, functionName: "totalHypeReceived" }),
      client.readContract({ ...t, functionName: "paused" }),
      client.readContract({ ...t, functionName: "spentToday" }),
      client.readContract({ ...t, functionName: "dailyHypeLimit" }),
      client.readContract({ ...t, functionName: "maxHypePerCall" }),
      client.getLogs({ address: TREASURY, events: treasuryEvents, fromBlock: from, toBlock: block }).catch(() => []),
    ]);
    const burned = TOKEN ? await client.readContract({ ...t, functionName: "totalBurned", args: [TOKEN] }) : undefined;
    const label: Record<string, string> = { HypeReceived: "Fees received", Executed: "Strategy executed", Burned: "Tokens burned", Withdrawn: "Withdrawal" };
    const activity = logs.reverse().slice(0, 8).map((l) => {
      const args = l.args as { amount?: bigint; value?: bigint };
      return { kind: label[l.eventName] ?? l.eventName, amount: args.amount ?? args.value, tx: l.transactionHash!, block: l.blockNumber! };
    });
    d.treasury = { hype, received, paused, spent, daily, perCall, burned, activity };
  }

  {
    const p = { address: PRIZE_POOL, abi: prizeAbi } as const;
    const [available, paid, rounds, logs] = await Promise.all([
      client.readContract({ ...p, functionName: "available" }),
      client.readContract({ ...p, functionName: "totalPaid" }),
      client.readContract({ ...p, functionName: "roundsPaid" }),
      client.getLogs({ address: PRIZE_POOL, event: roundPaidEvt, fromBlock: from, toBlock: block }).catch(() => []),
    ]);
    const recent = logs.reverse().slice(0, 4).map((l) => ({ roundId: l.args.roundId!, pot: l.args.pot!, winners: l.args.winners!, amounts: l.args.amounts!, tx: l.transactionHash! }));
    d.prize = { available, paid, rounds, recent };
  }

  if (POOL_ID) {
    const [pending, feePips] = await Promise.all([
      client.readContract({ address: HOOK, abi: hookAbi, functionName: "pendingCreator", args: [POOL_ID] }),
      client.readContract({ address: HOOK, abi: hookAbi, functionName: "currentBuyFeeRate", args: [POOL_ID] }),
    ]);
    d.pool = { pending, feePips };
  }
  return d;
}
