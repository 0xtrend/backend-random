import "dotenv/config";
import { createPublicClient, createWalletClient, http, parseEther, formatEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";
import { encodeFunctionData, keccak256, toBytes } from "viem";
import { elysium, treasuryAbi, erc20Abi, prizePoolAbi } from "./chain.js";
import { runDraw } from "./draw.js";
import { buildAddLiquidity, buildClaimCreatorFees, MONTRA_HOOK, montraHookAbi, type Call } from "./montra.js";

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined || v === "") throw new Error(`Missing env ${k}`);
  return v;
};

const RPC = env("ELYSIUM_RPC_URL", "https://rpc.elysium.kinetiq.xyz");
const TREASURY = env("TREASURY_ADDRESS") as Address;
const TOKEN = env("TOKEN_ADDRESS") as Address;
const POOL_ID = env("POOL_ID") as `0x${string}`; // Montra/Uniswap v4 pool id (bytes32)
const DRY_RUN = env("DRY_RUN", "true") !== "false";
const INTERVAL = Number(env("INTERVAL_SECONDS", "900"));
const MIN_HYPE = parseEther(env("MIN_HYPE_TO_ACT", "0.5"));
// Only the liquidity half may be spent per run; the prize half stays in the Treasury for the draw.
const PRIZE_POOL = (process.env.PRIZE_POOL_ADDRESS || undefined) as Address | undefined;
const DRAW_MINUTES = Number(env("DRAW_MINUTES", "15"));
const DRAW_ENABLED = env("DRAW_ENABLED", "true") !== "false";
const MIN_POT = parseEther(env("MIN_POT_HYPE", "0.05")); // below this the pot rolls into the next round
const TOKEN_START_BLOCK = BigInt(env("TOKEN_START_BLOCK", "0"));
const EXCLUDE = (process.env.EXCLUDE ?? "").split(",").map((x) => x.trim()).filter(Boolean) as Address[];
const LIQUIDITY_SHARE = Number(env("LIQUIDITY_SHARE", "0.5"));

const pub = createPublicClient({ chain: elysium, transport: http(RPC) });
const account = DRY_RUN ? null : privateKeyToAccount(env("OPERATOR_KEY") as `0x${string}`);
const wallet = account ? createWalletClient({ chain: elysium, transport: http(RPC), account }) : null;

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

async function send(call: Call) {
  log(`→ ${call.label} target=${call.target} value=${formatEther(call.value)} HYPE`);
  if (DRY_RUN || !wallet) return log("  (dry run, not sent)");
  const hash = await wallet.writeContract({ address: TREASURY, abi: treasuryAbi, functionName: "execute", args: [call.target, call.value, call.data] });
  const r = await pub.waitForTransactionReceipt({ hash });
  log(`  ${r.status} ${elysium.blockExplorers.default.url}/tx/${hash}`);
  if (r.status !== "success") throw new Error(`${call.label} reverted`);
}

async function tick() {
  if (await pub.readContract({ address: TREASURY, abi: treasuryAbi, functionName: "paused" })) return log("Treasury paused, skipping");

  // 1. Claim creator fees
  const pending = await pub.readContract({ address: MONTRA_HOOK, abi: montraHookAbi, functionName: "pendingCreator", args: [POOL_ID] });
  if (pending > 0n) await send(buildClaimCreatorFees(TREASURY, POOL_ID));
  else log("claim: nothing pending");

  // 2. Read state
  const [hype, tokenBal, maxPerCall, daily, spent, received] = await Promise.all([
    pub.getBalance({ address: TREASURY }),
    pub.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [TREASURY] }),
    pub.readContract({ address: TREASURY, abi: treasuryAbi, functionName: "maxHypePerCall" }),
    pub.readContract({ address: TREASURY, abi: treasuryAbi, functionName: "dailyHypeLimit" }),
    pub.readContract({ address: TREASURY, abi: treasuryAbi, functionName: "spentToday" }),
    pub.readContract({ address: TREASURY, abi: treasuryAbi, functionName: "totalHypeReceived" }),
  ]);
  log(`treasury HYPE=${formatEther(hype)} token=${formatEther(tokenBal)} lifetimeFees=${formatEther(received)} spentToday=${formatEther(spent)}/${formatEther(daily)}`);

  // 3. Split: half of lifetime fees is the prize pot (drawn every DRAW_MINUTES, see draw.ts),
  //    half is the liquidity budget. Liquidity is only spent once the Montra LP path is confirmed.
  const potShare = received / 2n;
  log(`split: prize half=${formatEther(potShare)} HYPE, liquidity half=${formatEther(received - potShare)} HYPE (lifetime)`);

  let amount = (hype * BigInt(Math.round(LIQUIDITY_SHARE * 10_000))) / 10_000n;
  const remainingDaily = daily > spent ? daily - spent : 0n;
  if (amount > maxPerCall) amount = maxPerCall;
  if (amount > remainingDaily) amount = remainingDaily;
  if (amount < MIN_HYPE) return log(`liquidity: ${formatEther(amount)} HYPE below minimum, idle`);

  const lp = buildAddLiquidity(TREASURY, TOKEN, amount);
  if (!lp) return log(`liquidity: Montra LP not configured yet, holding ${formatEther(amount)} HYPE`);
  await send(lp);
}

// ---- draws: one per DRAW_MINUTES, aligned to the clock (:00 :15 :30 :45 for 15) ----
let drawFrom: bigint | null = null;
let carry = 0n;

async function drawRound(roundId: bigint) {
  const head = await pub.getBlockNumber();
  if (drawFrom === null) { drawFrom = head; return log(`draw: first round starts at block ${head}`); }
  const label = `round-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
  await new Promise((r) => setTimeout(r, 7_000)); // let the next drand round publish
  const maxPotWei = PRIZE_POOL ? await pub.readContract({ address: PRIZE_POOL, abi: prizePoolAbi, functionName: "maxPotPerRound" }) : undefined;
  const res = await runDraw({ rpc: RPC, token: TOKEN, treasury: TREASURY, tokenStartBlock: TOKEN_START_BLOCK, fromBlock: drawFrom, toBlock: head, label, carryWei: carry, maxPotWei, exclude: EXCLUDE });
  drawFrom = head + 1n;
  if (res.status === "skipped" || res.pot < MIN_POT) {
    carry = res.pot;
    return log(`draw ${label}: rolled over ${formatEther(res.pot)} HYPE (${res.status === "skipped" ? res.reason : "pot below minimum"})`);
  }
  log(`draw ${label}: pot ${formatEther(res.pot)} HYPE -> ${res.file}`);
  for (const w of res.winners) log(`  #${w.place} ${w.wallet} ${formatEther(w.amountWei)} HYPE`);
  carry = res.rollover; // anything above the pool's per-round maximum
  if (!PRIZE_POOL) return log("  PRIZE_POOL_ADDRESS not set: pay manually");
  const pot = res.pot;
  const resultsHash = keccak256(toBytes(readFileSync(res.file, "utf8")));

  // 1. Treasury -> PrizePool (allowlisted fund() call, counts toward the Treasury daily limit)
  await send({ target: PRIZE_POOL, value: pot, data: encodeFunctionData({ abi: prizePoolAbi, functionName: "fund" }), label: "fund prize pool" });
  // 2. PrizePool pays 50/30/20 (split computed on-chain)
  log(`-> payRound ${roundId} pot=${formatEther(pot)} HYPE`);
  if (DRY_RUN || !wallet) return log("  (dry run, not sent)");
  const hash = await wallet.writeContract({ address: PRIZE_POOL, abi: prizePoolAbi, functionName: "payRound", args: [roundId, pot, res.winners.map((w) => w.wallet) as [Address, Address, Address], resultsHash] });
  const r = await pub.waitForTransactionReceipt({ hash });
  log(`  ${r.status} ${elysium.blockExplorers.default.url}/tx/${hash}`);
}

function scheduleDraws() {
  const period = DRAW_MINUTES * 60_000;
  const roundEnd = Date.now() - (Date.now() % period) + period;
  setTimeout(async () => {
    try { await tick(); await drawRound(BigInt(roundEnd / 1000)); } catch (e) { log("draw error:", (e as Error).message); }
    scheduleDraws();
  }, period - (Date.now() % period));
}

async function main() {
  log(`keeper start chain=${elysium.id} treasury=${TREASURY} dryRun=${DRY_RUN} draw=${DRAW_ENABLED ? `every ${DRAW_MINUTES}m` : "off"}`);
  const once = process.argv.includes("--once");
  if (!once && DRAW_ENABLED) { drawFrom = await pub.getBlockNumber(); scheduleDraws(); }
  do {
    try { await tick(); } catch (e) { log("tick error:", (e as Error).message); }
    if (!once) await new Promise((r) => setTimeout(r, INTERVAL * 1000));
  } while (!once);
}

main();
