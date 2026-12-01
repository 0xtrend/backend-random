/**
 * Holder draw, one per round (default: every 15 minutes, on :00 :15 :30 :45 UTC).
 *
 *   npm run draw            one-off draw for FROM_BLOCK..TO_BLOCK (env), writes draws/<label>.json
 *   (the keeper calls runDraw() automatically at the end of every round)
 *
 * 1. Rebuild every balance from the token's Transfer logs (exact integers, no rounding).
 * 2. Weight = time-weighted average balance over the round, capped at 3.00% of supply.
 *    Any wallet above 3.10% of supply at any moment in the round is disqualified.
 *    Treasury, PoolManager (LP), Montra hook, burn/zero addresses and EXCLUDE are not eligible.
 * 3. Randomness = the first drand quicknet round published AFTER the round ends. Nobody (us included)
 *    can know it while the round is open, and anyone can fetch it and re-run this script.
 * 4. Three distinct winners, weighted, in draw order: 50% / 30% / 20% of the pot.
 *    Pot = half of the HYPE the Treasury received during the round (totalHypeReceived delta / 2)
 *    plus anything rolled over from rounds that were skipped.
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { createPublicClient, http, parseAbiItem, keccak256, encodePacked, formatEther, getAddress, type Address } from "viem";
import { elysium, treasuryAbi } from "./chain.js";
import { MONTRA_HOOK, UNIV4_POOL_MANAGER } from "./montra.js";

const DRAND_URL = "https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971"; // quicknet
const DRAND_GENESIS = 1692803367n, DRAND_PERIOD = 3n;
const CAP_BPS = 300n; // 3.00%
const DQ_BPS = 310n; // 3.10%
const SPLITS = [50n, 30n, 20n];
const WINDOW = 9_000n; // RPC log range limit

const transferEvt = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const supplyAbi = [{ type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }] as const;

/** getLogs that halves the block range whenever the RPC refuses (over 10k blocks or over 10k logs). */
async function getLogsSplit(pub: any, token: Address, from: bigint, to: bigint): Promise<any[]> {
  try {
    return await pub.getLogs({ address: token, event: transferEvt, fromBlock: from, toBlock: to });
  } catch (e) {
    if (to <= from) throw e;
    const mid = (from + to) / 2n;
    return [...(await getLogsSplit(pub, token, from, mid)), ...(await getLogsSplit(pub, token, mid + 1n, to))];
  }
}

export type DrawOpts = {
  rpc: string; token: Address; treasury: Address; tokenStartBlock: bigint;
  fromBlock: bigint; toBlock: bigint; label: string;
  carryWei?: bigint; potWei?: bigint; maxPotWei?: bigint; exclude?: Address[]; drandRound?: number;
};
export type DrawResult =
  | { status: "drawn"; pot: bigint; rollover: bigint; file: string; winners: { place: number; wallet: Address; amountWei: bigint }[] }
  | { status: "skipped"; reason: string; pot: bigint };

/** drand quicknet round that is published first after unix time `t`. */
export const drandRoundAfter = (t: bigint) => Number((t - DRAND_GENESIS) / DRAND_PERIOD + 2n);

export async function runDraw(o: DrawOpts): Promise<DrawResult> {
  const pub = createPublicClient({ chain: elysium, transport: http(o.rpc) });
  const excluded = new Set<Address>([
    "0x0000000000000000000000000000000000000000", "0x000000000000000000000000000000000000dEaD",
    o.treasury, getAddress(UNIV4_POOL_MANAGER), getAddress(MONTRA_HOOK), o.token, ...(o.exclude ?? []),
  ].map((a) => getAddress(a)));

  const tsCache = new Map<bigint, bigint>();
  const ts = async (b: bigint) => {
    if (!tsCache.has(b)) tsCache.set(b, (await pub.getBlock({ blockNumber: b })).timestamp);
    return tsCache.get(b)!;
  };

  // pot first: no point rebuilding balances for an empty round
  let pot: bigint;
  if (o.potWei !== undefined) pot = o.potWei;
  else {
    const [r0, r1] = await Promise.all([o.fromBlock, o.toBlock].map((b) => pub.readContract({ address: o.treasury, abi: treasuryAbi, functionName: "totalHypeReceived", blockNumber: b })));
    pot = (r1 - r0) / 2n + (o.carryWei ?? 0n);
  }
  const fullPot = pot;
  if (o.maxPotWei !== undefined && pot > o.maxPotWei) pot = o.maxPotWei; // the rest rolls over

  const supply = await pub.readContract({ address: o.token, abi: supplyAbi, functionName: "totalSupply", blockNumber: o.toBlock });
  const tStart = await ts(o.fromBlock), tEnd = await ts(o.toBlock);
  const duration = tEnd - tStart;
  if (duration <= 0n) return { status: "skipped", reason: "empty window", pot };

  const transfers: { block: bigint; idx: number; from: Address; to: Address; value: bigint }[] = [];
  for (let a = o.tokenStartBlock; a <= o.toBlock; a += WINDOW) {
    const b = a + WINDOW - 1n > o.toBlock ? o.toBlock : a + WINDOW - 1n;
    const logs = await getLogsSplit(pub, o.token, a, b);
    for (const l of logs) transfers.push({ block: l.blockNumber, idx: l.logIndex, from: getAddress(l.args.from!), to: getAddress(l.args.to!), value: l.args.value! });
  }
  transfers.sort((x, y) => (x.block === y.block ? x.idx - y.idx : x.block < y.block ? -1 : 1));

  const bal = new Map<Address, bigint>(), acc = new Map<Address, bigint>(), since = new Map<Address, bigint>();
  const dq = new Set<Address>();
  const get = (a: Address) => bal.get(a) ?? 0n;
  const checkDq = (a: Address) => { if (get(a) * 10_000n > supply * DQ_BPS) dq.add(a); };
  const settle = (a: Address, now: bigint) => {
    const s = since.get(a) ?? tStart;
    if (now > s) acc.set(a, (acc.get(a) ?? 0n) + get(a) * (now - s));
    since.set(a, now);
  };

  let started = false;
  const begin = () => { started = true; for (const a of bal.keys()) { since.set(a, tStart); checkDq(a); } };
  for (const t of transfers) {
    if (!started && t.block >= o.fromBlock) begin();
    if (started) { const now = await ts(t.block); settle(t.from, now); settle(t.to, now); }
    bal.set(t.from, get(t.from) - t.value);
    bal.set(t.to, get(t.to) + t.value);
    if (started) checkDq(t.to);
  }
  if (!started) begin();
  for (const a of bal.keys()) settle(a, tEnd);

  const cap = ((supply * CAP_BPS) / 10_000n) * duration; // cap in token-seconds, avoids dividing (no rounding to zero)
  const eligible: { wallet: Address; weight: bigint; avg: string }[] = [];
  for (const [a, sum] of acc) {
    if (excluded.has(a) || dq.has(a) || sum <= 0n) continue;
    eligible.push({ wallet: a, weight: sum > cap ? cap : sum, avg: formatEther(sum / duration) });
  }
  eligible.sort((x, y) => (x.wallet < y.wallet ? -1 : 1)); // deterministic order
  if (eligible.length < 3) return { status: "skipped", reason: `only ${eligible.length} eligible wallets`, pot };

  const round = o.drandRound ?? drandRoundAfter(tEnd);
  const res = await fetch(`${DRAND_URL}/public/${round}`);
  if (!res.ok) throw new Error(`drand round ${round} not available yet (${res.status})`);
  const rnd = (await res.json()) as { round: number; randomness: string; signature: string };

  const pool = [...eligible];
  const winners: Address[] = [];
  for (let i = 0; i < 3; i++) {
    const total = pool.reduce((s, e) => s + e.weight, 0n);
    const r = BigInt(keccak256(encodePacked(["bytes32", "uint256"], [`0x${rnd.randomness}`, BigInt(i)]))) % total;
    let run = 0n, k = 0;
    while (run + pool[k].weight <= r) run += pool[k++].weight;
    winners.push(pool[k].wallet);
    pool.splice(k, 1);
  }
  const prizes = winners.map((w, i) => ({ place: i + 1, wallet: w, amountWei: (pot * SPLITS[i]) / 100n }));

  const file = `draws/${o.label}.json`;
  mkdirSync("draws", { recursive: true });
  writeFileSync(file, JSON.stringify({
    label: o.label, token: o.token, treasury: o.treasury,
    fromBlock: o.fromBlock.toString(), toBlock: o.toBlock.toString(), startTime: tStart.toString(), endTime: tEnd.toString(), supply: supply.toString(),
    rules: { capPct: "3.00", disqualifyAbovePct: "3.10", splits: "50/30/20", excluded: [...excluded] },
    randomness: { source: "drand quicknet", round: rnd.round, value: rnd.randomness, signature: rnd.signature },
    potWei: pot.toString(), pot: formatEther(pot), rolloverWei: (fullPot - pot).toString(),
    disqualified: [...dq].filter((a) => !excluded.has(a)),
    eligible: eligible.map((e) => ({ wallet: e.wallet, avgBalance: e.avg, weight: e.weight.toString() })),
    winners: prizes.map((p) => ({ ...p, amountWei: p.amountWei.toString(), amount: formatEther(p.amountWei), payCall: `Treasury.withdraw(0x0000000000000000000000000000000000000000, ${p.wallet}, ${p.amountWei})` })),
  }, null, 2));
  return { status: "drawn", pot, rollover: fullPot - pot, file, winners: prizes };
}

// CLI: npm run draw
if (process.argv[1]?.endsWith("draw.ts")) {
  const env = (k: string, d?: string) => {
    const v = process.env[k] ?? d;
    if (v === undefined || v === "") throw new Error(`Missing env ${k}`);
    return v;
  };
  runDraw({
    rpc: env("ELYSIUM_RPC_URL", "https://rpc.elysium.kinetiq.xyz"),
    token: getAddress(env("TOKEN_ADDRESS")), treasury: getAddress(env("TREASURY_ADDRESS")),
    tokenStartBlock: BigInt(env("TOKEN_START_BLOCK")), fromBlock: BigInt(env("FROM_BLOCK")), toBlock: BigInt(env("TO_BLOCK")),
    label: env("DRAW_LABEL", `draw-${env("TO_BLOCK")}`),
    potWei: process.env.POT_WEI ? BigInt(process.env.POT_WEI) : undefined,
    drandRound: process.env.DRAND_ROUND ? Number(process.env.DRAND_ROUND) : undefined,
    exclude: (process.env.EXCLUDE ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((a) => getAddress(a)),
  }).then((r) => {
    if (r.status === "skipped") console.log(`skipped: ${r.reason} (pot ${formatEther(r.pot)} HYPE)`);
    else { console.log(`pot ${formatEther(r.pot)} HYPE → ${r.file}`); for (const w of r.winners) console.log(`#${w.place} ${w.wallet} ${formatEther(w.amountWei)} HYPE`); }
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
