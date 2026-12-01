import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

const E = (n: string) => ethers.parseEther(n);
const ROUND = 900n, DELAY = 300;
const H = ethers.ZeroHash;
const PID = ethers.id("pool");

async function setup() {
  const [admin, operator, guardian, a, b, c, rando] = await ethers.getSigners();
  const pool = await (await ethers.getContractFactory("PrizePool")).deploy(admin.address, operator.address, guardian.address, ROUND, DELAY);
  const t = await (await ethers.getContractFactory("Treasury")).deploy(admin.address, operator.address, guardian.address, E("10"), E("100"));
  const predicted = ethers.getCreateAddress({ from: admin.address, nonce: (await ethers.provider.getTransactionCount(admin.address)) + 1 });
  const hook = await (await ethers.getContractFactory("MockHook")).deploy(predicted);
  const splitter = await (await ethers.getContractFactory("FeeSplitter")).deploy(await hook.getAddress(), await t.getAddress(), await pool.getAddress(), admin.address);
  expect(await splitter.getAddress()).to.equal(predicted);
  await splitter.setPoolId(PID);
  return { pool, t, hook, splitter, admin, operator, guardian, a, b, c, rando };
}
const fees = async (s: any, hook: any, amount: string) => { await s.admin.sendTransaction({ to: await hook.getAddress(), value: E(amount) }); await s.splitter.connect(s.rando).claim(); };
const lastRound = async () => (BigInt(await time.latest()) / ROUND) * ROUND;

describe("FeeSplitter", () => {
  it("anyone can claim; fees split exactly 50/50 into prize pool and treasury", async () => {
    const s = await setup();
    await fees(s, s.hook, "10");
    expect(await ethers.provider.getBalance(await s.pool.getAddress())).to.equal(E("5"));
    expect(await s.t.totalHypeReceived()).to.equal(E("5"));
    expect(await s.splitter.totalSplit()).to.equal(E("10"));
  });
  it("pool id can be set once, settings are admin only", async () => {
    const s = await setup();
    await expect(s.splitter.setPoolId(PID)).to.be.revertedWithCustomError(s.splitter, "PoolIdAlreadySet");
    await expect(s.splitter.connect(s.rando).updateRecipient(s.rando.address)).to.be.revertedWithCustomError(s.splitter, "AccessControlUnauthorizedAccount");
  });
});

describe("PrizePool", () => {
  it("pays the whole pot 50/30/20 after the veto window, no cap", async () => {
    const s = await setup();
    await fees(s, s.hook, "2000"); // big fees, 1000 HYPE pot
    const w = [s.a.address, s.b.address, s.c.address] as [string, string, string];
    const before = await Promise.all([s.a, s.b, s.c].map((x) => ethers.provider.getBalance(x.address)));
    await s.pool.connect(s.operator).propose(await lastRound(), E("1000"), w, H);
    await expect(s.pool.connect(s.rando).finalize()).to.be.revertedWithCustomError(s.pool, "TooEarly");
    await time.increase(DELAY);
    await s.pool.connect(s.rando).finalize();
    const after = await Promise.all([s.a, s.b, s.c].map((x) => ethers.provider.getBalance(x.address)));
    expect(after.map((x, i) => x - before[i])).to.deep.equal([E("500"), E("300"), E("200")]);
  });

  it("has no withdraw: nobody can take funds out except as prizes", async () => {
    const s = await setup();
    expect((s.pool.interface as any).getFunction("withdraw")).to.equal(null);
  });

  it("guardian veto keeps the pot for the next round", async () => {
    const s = await setup();
    await fees(s, s.hook, "10");
    const w = [s.rando.address, s.b.address, s.c.address] as [string, string, string];
    await s.pool.connect(s.operator).propose(await lastRound(), E("5"), w, H);
    expect(await s.pool.available()).to.equal(0n);
    await s.pool.connect(s.guardian).veto();
    expect(await s.pool.available()).to.equal(E("5"));
    await expect(s.pool.connect(s.rando).finalize()).to.be.revertedWithCustomError(s.pool, "NoPendingRound");
  });

  it("one round at a time, no repeats, no future rounds, pot <= pool, operator only", async () => {
    const s = await setup();
    await fees(s, s.hook, "10");
    const w = [s.a.address, s.b.address, s.c.address] as [string, string, string];
    const r = await lastRound();
    await expect(s.pool.connect(s.operator).propose(r, E("6"), w, H)).to.be.revertedWithCustomError(s.pool, "NotEnoughFunds");
    await expect(s.pool.connect(s.operator).propose(r + ROUND, E("1"), w, H)).to.be.revertedWithCustomError(s.pool, "BadRound");
    await expect(s.pool.connect(s.operator).propose(r, E("1"), [s.a.address, s.a.address, s.c.address], H)).to.be.revertedWithCustomError(s.pool, "BadWinners");
    await expect(s.pool.connect(s.rando).propose(r, E("1"), w, H)).to.be.revertedWithCustomError(s.pool, "AccessControlUnauthorizedAccount");
    await s.pool.connect(s.operator).propose(r, E("1"), w, H);
    await expect(s.pool.connect(s.operator).propose(r, E("1"), w, H)).to.be.revertedWithCustomError(s.pool, "RoundPending");
    await time.increase(DELAY); await s.pool.finalize();
    await expect(s.pool.connect(s.operator).propose(r, E("1"), w, H)).to.be.revertedWithCustomError(s.pool, "BadRound");
  });

  it("keeps a prize for a winner that can't receive, claimable to another address", async () => {
    const s = await setup();
    await fees(s, s.hook, "2");
    const rej = await (await ethers.getContractFactory("Rejecter")).deploy();
    await s.pool.connect(s.operator).propose(await lastRound(), E("1"), [await rej.getAddress(), s.a.address, s.b.address], H);
    await time.increase(DELAY); await s.pool.finalize();
    expect(await s.pool.owed(await rej.getAddress())).to.equal(E("0.5"));
    const bal = await ethers.provider.getBalance(s.c.address);
    await rej.claimFrom(await s.pool.getAddress(), s.c.address);
    expect((await ethers.provider.getBalance(s.c.address)) - bal).to.equal(E("0.5"));
  });

  it("guardian pauses, only admin unpauses", async () => {
    const s = await setup();
    await s.pool.connect(s.guardian).pause();
    await expect(s.pool.connect(s.guardian).unpause()).to.be.revertedWithCustomError(s.pool, "AccessControlUnauthorizedAccount");
    await s.pool.unpause();
  });
});
