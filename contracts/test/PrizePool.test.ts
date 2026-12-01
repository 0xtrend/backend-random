import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

const E = (n: string) => ethers.parseEther(n);
const ROUND = 900n;
const H = ethers.ZeroHash;

async function setup() {
  const [admin, operator, guardian, a, b, c, rando] = await ethers.getSigners();
  const pool = await (await ethers.getContractFactory("PrizePool")).deploy(admin.address, operator.address, guardian.address, ROUND, E("5"), E("20"));
  // fund through a Treasury allowlisted call, the same way the keeper does
  const t = await (await ethers.getContractFactory("Treasury")).deploy(admin.address, operator.address, guardian.address, E("10"), E("100"));
  await admin.sendTransaction({ to: await t.getAddress(), value: E("20") });
  await t.setAllowedCall(await pool.getAddress(), pool.interface.getFunction("fund")!.selector, true);
  await t.connect(operator).execute(await pool.getAddress(), E("10"), pool.interface.encodeFunctionData("fund"));
  return { pool, t, admin, operator, guardian, a, b, c, rando };
}
const lastRound = async () => (BigInt(await time.latest()) / ROUND) * ROUND;

describe("PrizePool", () => {
  it("is funded by the Treasury and pays 50/30/20", async () => {
    const { pool, operator, a, b, c } = await setup();
    expect(await pool.totalFunded()).to.equal(E("10"));
    const before = await Promise.all([a, b, c].map((s) => ethers.provider.getBalance(s.address)));
    await pool.connect(operator).payRound(await lastRound(), E("1"), [a.address, b.address, c.address], H);
    const after = await Promise.all([a, b, c].map((s) => ethers.provider.getBalance(s.address)));
    expect(after.map((x, i) => x - before[i])).to.deep.equal([E("0.5"), E("0.3"), E("0.2")]);
    expect(await pool.totalPaid()).to.equal(E("1"));
  });

  it("allows one payout per round and no future rounds", async () => {
    const { pool, operator, a, b, c } = await setup();
    const w = [a.address, b.address, c.address] as [string, string, string];
    const r = await lastRound();
    await pool.connect(operator).payRound(r, E("1"), w, H);
    await expect(pool.connect(operator).payRound(r, E("1"), w, H)).to.be.revertedWithCustomError(pool, "BadRound");
    await expect(pool.connect(operator).payRound(r + ROUND, E("1"), w, H)).to.be.revertedWithCustomError(pool, "BadRound");
    await expect(pool.connect(operator).payRound(r + 1n, E("1"), w, H)).to.be.revertedWithCustomError(pool, "BadRound");
    await time.increase(Number(ROUND));
    await pool.connect(operator).payRound(r + ROUND, E("1"), w, H);
  });

  it("enforces pot and daily limits, distinct winners, operator only", async () => {
    const { pool, operator, a, b, c, rando } = await setup();
    const r = await lastRound();
    await expect(pool.connect(operator).payRound(r, E("6"), [a.address, b.address, c.address], H)).to.be.revertedWithCustomError(pool, "PotTooLarge");
    await expect(pool.connect(operator).payRound(r, E("1"), [a.address, a.address, c.address], H)).to.be.revertedWithCustomError(pool, "BadWinners");
    await expect(pool.connect(rando).payRound(r, E("1"), [a.address, b.address, c.address], H)).to.be.revertedWithCustomError(pool, "AccessControlUnauthorizedAccount");
    await pool.setLimits(E("5"), E("6"));
    await pool.connect(operator).payRound(r, E("5"), [a.address, b.address, c.address], H);
    await time.increase(Number(ROUND));
    await expect(pool.connect(operator).payRound(r + ROUND, E("2"), [a.address, b.address, c.address], H)).to.be.revertedWithCustomError(pool, "DailyLimit");
  });

  it("keeps a prize for a winner that can't receive, claimable later", async () => {
    const { pool, operator, a, b } = await setup();
    const rej = await (await ethers.getContractFactory("Rejecter")).deploy();
    await pool.connect(operator).payRound(await lastRound(), E("1"), [await rej.getAddress(), a.address, b.address], H);
    expect(await pool.owed(await rej.getAddress())).to.equal(E("0.5"));
    expect(await pool.available()).to.equal(E("9"));
    await expect(pool.withdraw(a.address, E("9.5"))).to.be.revertedWithCustomError(pool, "NotEnoughFunds");
    const bal = await ethers.provider.getBalance(b.address);
    await rej.claimFrom(await pool.getAddress(), b.address);
    expect((await ethers.provider.getBalance(b.address)) - bal).to.equal(E("0.5"));
    expect(await pool.totalOwed()).to.equal(0n);
  });

  it("guardian pauses, only admin unpauses", async () => {
    const { pool, operator, guardian, a, b, c } = await setup();
    await pool.connect(guardian).pause();
    await expect(pool.connect(operator).payRound(await lastRound(), E("1"), [a.address, b.address, c.address], H)).to.be.revertedWithCustomError(pool, "EnforcedPause");
    await expect(pool.connect(guardian).unpause()).to.be.revertedWithCustomError(pool, "AccessControlUnauthorizedAccount");
    await pool.unpause();
  });
});
