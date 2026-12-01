/**
 * End-to-end check against a local fork of Elysium mainnet, using the REAL Montra hook and our
 * REAL deployed FeeSplitter / PrizePool / Treasury. Nothing is sent to the real chain.
 *
 *   FORK=1 POOL_ID=0x... npx hardhat run scripts/fork-check.ts
 *
 * POOL_ID must be a live Montra pool paired with native HYPE that has unclaimed creator fees.
 */
import { ethers, network } from "hardhat";

const HOOK = "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec";
const TREASURY = "0x8e309Ae10d93c8091dc11C09749dBc5F8A3810Aa";
const SPLITTER = "0xff0193861B40A4cD05212F698B67A76637944373";
const POOL = "0xD7155ce9fa3f483E9C617074264Ec563864e88c2";
const ADMIN = "0xd4c662aefb6abf7abb5df5d304fe3309ac70ccc1";
const KEEPER = "0xF4F329971a1Fb06088BB38f759EbD06586A34683";

const hookAbi = [
  "function recipientOf(bytes32) view returns (address)",
  "function pendingCreator(bytes32) view returns (uint256)",
  "function quoteOf(bytes32) view returns (address)",
  "function updateRecipient(bytes32,address)",
];
const E = ethers.formatEther;
let fails = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? "PASS" : "FAIL"}  ${msg}`); if (!ok) fails++; };

async function as(addr: string) {
  await network.provider.request({ method: "hardhat_impersonateAccount", params: [addr] });
  await network.provider.send("hardhat_setBalance", [addr, "0x56BC75E2D63100000"]); // 100 HYPE for gas
  return ethers.getSigner(addr);
}

async function main() {
  const poolId = process.env.POOL_ID!;
  const hook = new ethers.Contract(HOOK, hookAbi, ethers.provider);
  const splitter = await ethers.getContractAt("FeeSplitter", SPLITTER);
  const pool = await ethers.getContractAt("PrizePool", POOL);
  const treasury = await ethers.getContractAt("Treasury", TREASURY);

  const recipient: string = await hook.recipientOf(poolId);
  const pending: bigint = await hook.pendingCreator(poolId);
  console.log(`fork block ${await ethers.provider.getBlockNumber()}, pool ${poolId}`);
  console.log(`recipient ${recipient}, unclaimed ${E(pending)}, quote ${await hook.quoteOf(poolId)}`);

  // 1. Move that pool's creator fees to our FeeSplitter (what you choose at launch)
  await (hook.connect(await as(recipient)) as any).updateRecipient(poolId, SPLITTER);
  check((await hook.recipientOf(poolId)).toLowerCase() === SPLITTER.toLowerCase(), "Montra accepts the FeeSplitter contract as creator-fee recipient");
  await splitter.connect(await as(ADMIN)).setPoolId(poolId);

  // 2. Anyone claims; fees split 50/50
  const [p0, t0, tr0] = await Promise.all([ethers.provider.getBalance(POOL), ethers.provider.getBalance(TREASURY), treasury.totalHypeReceived()]);
  const [rando] = await ethers.getSigners();
  const tx = await splitter.connect(rando).claim();
  const rc = await tx.wait();
  const [p1, t1, tr1] = await Promise.all([ethers.provider.getBalance(POOL), ethers.provider.getBalance(TREASURY), treasury.totalHypeReceived()]);
  const claimed = (p1 - p0) + (t1 - t0);
  console.log(`claimed ${E(claimed)} HYPE (gas ${rc!.gasUsed}) -> prize pool +${E(p1 - p0)}, treasury +${E(t1 - t0)}`);
  check(claimed > 0n, "real Montra claim pays native HYPE into the FeeSplitter");
  check(claimed >= pending * 99n / 100n, "claimed amount matches what Montra reported as unclaimed");
  check(p1 - p0 === claimed / 2n, "exactly half went to the prize pool");
  check(tr1 - tr0 === t1 - t0, "Treasury recorded its half as fees received");
  check((await ethers.provider.getBalance(SPLITTER)) === 0n, "nothing left stuck in the FeeSplitter");
  check((await hook.pendingCreator(poolId)) === 0n, "Montra shows no unclaimed fees after the claim");

  // 3. Round: keeper proposes, guardian vetoes a bad one, then a good one pays out
  const keeper = await as(KEEPER);
  const [, w1, w2, w3, thief] = await ethers.getSigners();
  const now = BigInt((await ethers.provider.getBlock("latest"))!.timestamp);
  const round = (now / 900n) * 900n;
  const pot = await pool.available();
  await pool.connect(keeper).propose(round, pot, [thief.address, w2.address, w3.address], ethers.ZeroHash);
  await pool.connect(await as(ADMIN)).veto();
  check((await pool.available()) === pot, "guardian veto keeps the whole pot in the pool");

  await network.provider.send("evm_increaseTime", [900]); await network.provider.send("evm_mine");
  const round2 = round + 900n;
  const before = await Promise.all([w1, w2, w3].map((s) => ethers.provider.getBalance(s.address)));
  await pool.connect(keeper).propose(round2, pot, [w1.address, w2.address, w3.address], ethers.id("results"));
  await network.provider.send("evm_increaseTime", [301]); await network.provider.send("evm_mine");
  await pool.connect(rando).finalize();
  const got = (await Promise.all([w1, w2, w3].map((s) => ethers.provider.getBalance(s.address)))).map((b, i) => b - before[i]);
  console.log(`payout of ${E(pot)} HYPE: ${got.map(E).join(" / ")}`);
  check(got[0] === pot * 50n / 100n && got[1] === pot * 30n / 100n && got[0] + got[1] + got[2] === pot, "winners paid exactly 50 / 30 / 20 of the full pot");
  check((await pool.available()) === 0n, "pool emptied into prizes, nothing left behind");

  // 4. Nobody can take money out
  const admin = await as(ADMIN);
  await network.provider.send("hardhat_setBalance", [POOL, "0xDE0B6B3A7640000"]); // pretend 1 HYPE is in the pool
  check(!(pool.interface as any).getFunction("withdraw"), "PrizePool has no withdraw function");
  let blocked = false;
  try { await pool.connect(admin).propose(round2 + 900n, 1n, [admin.address, w2.address, w3.address], ethers.ZeroHash); } catch { blocked = true; }
  check(blocked, "admin wallet cannot propose itself as a winner (operator only)");

  console.log(fails ? `\n${fails} check(s) FAILED` : "\nALL CHECKS PASSED");
  if (fails) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
