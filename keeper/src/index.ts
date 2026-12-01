import "dotenv/config";
import { createPublicClient, createWalletClient, http, parseEther, formatEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";
import { keccak256, toBytes } from "viem";
import { elysium, treasuryAbi, erc20Abi, prizePoolAbi, feeSplitterAbi } from "./chain.js";
import { runDraw } from "./draw.js";
import { buildAddLiquidity, MONTRA_HOOK, montraHookAbi, type Call } from "./montra.js";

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
const PRIZE_POOL = env("PRIZE_POOL_ADDRESS") as Address;
const FEE_SPLITTER = env("FEE_SPLITTER_ADDRESS") as Address; // the Montra creator-fee recipient
const DRAW_MINUTES = Number(env("DRAW_MINUTES", "15"));
const DRAW_ENABLED = env("DRAW_ENABLED", "true") !== "false";
const MIN_POT = parseEther(env("MIN_POT_HYPE", "0.05")); // below this the pot simply stays for the next round
const TOKEN_START_BLOCK = BigInt(env("TOKEN_START_BLOCK", "0"));
const EXCLUDE = (process.env.EXCLUDE ?? "").split(",").map((x) => x.trim()).filter(Boolean) as Address[];
const LIQUIDITY_SHARE = Number(env("LIQUIDITY_SHARE", "1")); // share of the Treasury balance used per run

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

/** Plain transaction from the operator wallet (not through the Treasury). */
async function direct(address: Address, abi: any, functionName: string, args: unknown[], label: string) {
  log(`-> ${label}`);
  if (DRY_RUN || !wallet) return log("  (dry run, not sent)");
  const hash = await wallet.writeContract({ address, abi, functionName, args } as any);
  const r = await pub.waitForTransactionReceipt({ hash });
  log(`  ${r.status} ${elysium.blockExplorers.default.url}/tx/${hash}`);
  if (r.status !== "success") throw new Error(`${label} reverted`);
}

async function tick() {
  if (await pub.readContract({ address: TREASURY, abi: treasuryAbi, functionName: "paused" })) return log("Treasury paused, skipping");

  // 1. Claim creator fees through the splitter (permissionless): 50% -> PrizePool, 50% -> Treasury, on-chain
  const pending = await pub.readContract({ address: MONTRA_HOOK, abi: montraHookAbi, functionName: "pendingCreator", args: [POOL_ID] });
  if (pending > 0n) await direct(FEE_SPLITTER, feeSplitterAbi, "claim", [], `claim + split ${formatEther(pending)} HYPE`);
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

  // 3. Everything in the Treasury is the liquidity half (the prize half already went to the PrizePool).
  log(`liquidity funds received (lifetime): ${formatEther(received)} HYPE`);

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

async function finalizeIfReady() {
  const [roundId, , readyAt] = await pub.readContract({ address: PRIZE_POOL, abi: prizePoolAbi, functionName: "pending" });
  if (roundId === 0n) return;
  const wait = Number(readyAt) * 1000 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait + 3_000));
  await direct(PRIZE_POOL, prizePoolAbi, "finalize", [], `finalize round ${roundId}`);
}

async function drawRound(roundId: bigint) {
  const head = await pub.getBlockNumber();
  if (drawFrom === null) { drawFrom = head; return log(`draw: first round starts at block ${head}`); }
  await finalizeIfReady(); // previous round, if it is still waiting
  const pot = await pub.readContract({ address: PRIZE_POOL, abi: prizePoolAbi, functionName: "available" });
  const label = `round-${new Date(Number(roundId) * 1000).toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
  const from = drawFrom;
  drawFrom = head + 1n;
  if (pot < MIN_POT) return log(`draw ${label}: pot ${formatEther(pot)} HYPE below minimum, it stays for the next round`);

  await new Promise((r) => setTimeout(r, 7_000)); // let the next drand round publish
  const res = await runDraw({ rpc: RPC, token: TOKEN, treasury: TREASURY, tokenStartBlock: TOKEN_START_BLOCK, fromBlock: from, toBlock: head, label, potWei: pot, exclude: [...EXCLUDE, PRIZE_POOL, FEE_SPLITTER] });
  if (res.status === "skipped") return log(`draw ${label}: skipped (${res.reason}), pot stays for the next round`);
  log(`draw ${label}: pot ${formatEther(res.pot)} HYPE -> ${res.file}`);
  for (const w of res.winners) log(`  #${w.place} ${w.wallet} ${formatEther(w.amountWei)} HYPE`);

  const resultsHash = keccak256(toBytes(readFileSync(res.file, "utf8")));
  await direct(PRIZE_POOL, prizePoolAbi, "propose", [roundId, res.pot, res.winners.map((w) => w.wallet), resultsHash], `propose ${label}`);
  // pay out once the guardian's veto window has passed
  finalizeIfReady().catch((e) => log("finalize error:", (e as Error).message));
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
