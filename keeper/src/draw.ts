/**
 * Weekly holder draw.
 *
 *   npm run draw            (reads env, writes draws/<label>.json)
 *
 * 1. Rebuild every balance from the token's Transfer logs (exact integers, no rounding).
 * 2. Weight = time-weighted average balance over [WEEK_START, WEEK_END], capped at 3.00% of supply.
 *    Any wallet above 3.10% of supply at any moment in the week is disqualified.
 *    Treasury, PoolManager (LP), Montra hook, burn/zero addresses and EXCLUDE are not eligible.
 * 3. Randomness = drand quicknet round DRAND_ROUND (publish the round number BEFORE the week ends;
 *    anyone can fetch it and re-run this script to get the same winners).
 * 4. Three distinct winners, weighted, in draw order: 50% / 30% / 20% of the pot.
 *    Pot = half of the HYPE the Treasury received during the week (totalHypeReceived delta / 2).
 *
 * The script only computes and records. Prizes are paid by the admin with
 * Treasury.withdraw(0x0, winner, amount); the output lists the exact calls.
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { createPublicClient, http, parseAbiItem, keccak256, encodePacked, formatEther, getAddress, type Address } from "viem";
import { elysium, treasuryAbi } from "./chain.js";
import { MONTRA_HOOK, UNIV4_POOL_MANAGER } from "./montra.js";

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined || v === "") throw new Error(`Missing env ${k}`);
  return v;
};

const RPC = env("ELYSIUM_RPC_URL", "https://rpc.elysium.kinetiq.xyz");
const TOKEN = getAddress(env("TOKEN_ADDRESS"));
const TREASURY = getAddress(env("TREASURY_ADDRESS"));
const TOKEN_START = BigInt(env("TOKEN_START_BLOCK")); // block the token was created in
const WEEK_START = BigInt(env("WEEK_START_BLOCK"));
const WEEK_END = BigInt(env("WEEK_END_BLOCK"));
const DRAND_ROUND = env("DRAND_ROUND");
const LABEL = env("DRAW_LABEL", `draw-${WEEK_END}`);
const POT_OVERRIDE = process.env.POT_WEI; // optional: set the pot manually
const EXCLUDE = (process.env.EXCLUDE ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((a) => getAddress(a));

const DRAND_URL = "https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971"; // quicknet
const CAP_BPS = 300n; // 3.00%
const DQ_BPS = 310n; // 3.10%
const SPLITS = [50n, 30n, 20n];
const WINDOW = 9_000n; // RPC log range limit

const pub = createPublicClient({ chain: elysium, transport: http(RPC) });
const transferEvt = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const supplyAbi = [{ type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }] as const;

const excluded = new Set<Address>([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dEaD",
  TREASURY, getAddress(UNIV4_POOL_MANAGER), getAddress(MONTRA_HOOK), TOKEN, ...EXCLUDE,
]);

async function fetchTransfers() {
  const out: { block: bigint; idx: number; from: Address; to: Address; value: bigint }[] = [];
  for (let a = TOKEN_START; a <= WEEK_END; a += WINDOW) {
    const b = a + WINDOW - 1n > WEEK_END ? WEEK_END : a + WINDOW - 1n;
    const logs = await pub.getLogs({ address: TOKEN, event: transferEvt, fromBlock: a, toBlock: b });
    for (const l of logs) out.push({ block: l.blockNumber, idx: l.logIndex, from: getAddress(l.args.from!), to: getAddress(l.args.to!), value: l.args.value! });
  }
  return out.sort((x, y) => (x.block === y.block ? x.idx - y.idx : x.block < y.block ? -1 : 1));
}

const tsCache = new Map<bigint, bigint>();
async function ts(block: bigint) {
  if (!tsCache.has(block)) tsCache.set(block, (await pub.getBlock({ blockNumber: block })).timestamp);
  return tsCache.get(block)!;
}

async function drand(round: string) {
  const r = await fetch(`${DRAND_URL}/public/${round}`);
  if (!r.ok) throw new Error(`drand round ${round} not available yet (${r.status})`);
  const j = (await r.json()) as { round: number; randomness: string; signature: string };
  return j;
}

async function main() {
  const supply = await pub.readContract({ address: TOKEN, abi: supplyAbi, functionName: "totalSupply", blockNumber: WEEK_END });
  const tStart = await ts(WEEK_START), tEnd = await ts(WEEK_END);
  const duration = tEnd - tStart;
  if (duration <= 0n) throw new Error("WEEK_END must be after WEEK_START");

  const transfers = await fetchTransfers();
  console.log(`${transfers.length} transfers, supply ${formatEther(supply)}`);

  const bal = new Map<Address, bigint>();
  const acc = new Map<Address, bigint>(); // sum(balance * seconds) inside the week
  const since = new Map<Address, bigint>(); // timestamp the current balance started counting
  const dq = new Set<Address>();
  const get = (a: Address) => bal.get(a) ?? 0n;
  const checkDq = (a: Address) => { if (get(a) * 10_000n > supply * DQ_BPS) dq.add(a); };
  const settle = (a: Address, now: bigint) => {
    const s = since.get(a) ?? tStart;
    if (now > s) acc.set(a, (acc.get(a) ?? 0n) + get(a) * (now - s));
    since.set(a, now);
  };

  let started = false;
  for (const t of transfers) {
    if (!started && t.block >= WEEK_START) {
      started = true;
      for (const a of bal.keys()) { since.set(a, tStart); checkDq(a); }
    }
    if (started) {
      const now = await ts(t.block);
      settle(t.from, now); settle(t.to, now);
    }
    bal.set(t.from, get(t.from) - t.value);
    bal.set(t.to, get(t.to) + t.value);
    if (started || t.block >= WEEK_START) { checkDq(t.to); }
  }
  if (!started) for (const a of bal.keys()) { since.set(a, tStart); checkDq(a); }
  for (const a of bal.keys()) settle(a, tEnd);

  const cap = (supply * CAP_BPS) / 10_000n;
  const eligible: { wallet: Address; avg: string; weight: bigint }[] = [];
  for (const [a, sum] of acc) {
    if (excluded.has(a) || dq.has(a) || sum <= 0n) continue;
    // weight in "token-seconds"; comparing against cap*duration avoids dividing (no rounding to zero)
    const w = sum > cap * duration ? cap * duration : sum;
    eligible.push({ wallet: a, avg: formatEther(sum / duration), weight: w });
  }
  eligible.sort((x, y) => (x.wallet < y.wallet ? -1 : 1)); // deterministic order
  if (eligible.length < 3) throw new Error(`only ${eligible.length} eligible wallets`);

  const rnd = await drand(DRAND_ROUND);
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

  let pot: bigint;
  if (POT_OVERRIDE) pot = BigInt(POT_OVERRIDE);
  else {
    const [r0, r1] = await Promise.all([WEEK_START, WEEK_END].map((b) => pub.readContract({ address: TREASURY, abi: treasuryAbi, functionName: "totalHypeReceived", blockNumber: b })));
    pot = (r1 - r0) / 2n;
  }
  const prizes = winners.map((w, i) => ({ place: i + 1, wallet: w, share: `${SPLITS[i]}%`, amountWei: ((pot * SPLITS[i]) / 100n).toString(), amount: formatEther((pot * SPLITS[i]) / 100n), payCall: `Treasury.withdraw(0x0000000000000000000000000000000000000000, ${w}, ${(pot * SPLITS[i]) / 100n})` }));

  const result = {
    label: LABEL, token: TOKEN, treasury: TREASURY,
    weekStartBlock: WEEK_START.toString(), weekEndBlock: WEEK_END.toString(), supply: supply.toString(),
    rules: { capPct: "3.00", disqualifyAbovePct: "3.10", splits: "50/30/20", excluded: [...excluded] },
    randomness: { source: "drand quicknet", round: rnd.round, value: rnd.randomness, signature: rnd.signature },
    potWei: pot.toString(), pot: formatEther(pot),
    disqualified: [...dq].filter((a) => !excluded.has(a)),
    eligible: eligible.map((e) => ({ wallet: e.wallet, avgBalance: e.avg, weight: e.weight.toString() })),
    winners: prizes,
  };
  mkdirSync("draws", { recursive: true });
  writeFileSync(`draws/${LABEL}.json`, JSON.stringify(result, null, 2));
  console.log(`eligible ${eligible.length}, disqualified ${result.disqualified.length}, pot ${formatEther(pot)} HYPE`);
  for (const p of prizes) console.log(`#${p.place} ${p.wallet} ${p.amount} HYPE`);
  console.log(`saved draws/${LABEL}.json`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
