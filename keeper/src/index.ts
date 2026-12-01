import "dotenv/config";
import { createPublicClient, createWalletClient, http, parseEther, formatEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { elysium, treasuryAbi, erc20Abi } from "./chain.js";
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
// Only the liquidity half may be spent per run; the prize half stays in the Treasury for the weekly draw.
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

  // 3. Split: half of lifetime fees is the prize pot (paid weekly by the admin, see draw.ts),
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

