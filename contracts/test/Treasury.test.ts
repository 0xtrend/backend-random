import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

const E = (n: string) => ethers.parseEther(n);

async function setup() {
  const [admin, operator, guardian, rando] = await ethers.getSigners();
  const Treasury = await ethers.getContractFactory("Treasury");
  const t = await Treasury.deploy(admin.address, operator.address, guardian.address, E("2"), E("5"));
  const token = await (await ethers.getContractFactory("MockToken")).deploy();
  const router = await (await ethers.getContractFactory("MockRouter")).deploy(await token.getAddress());
  const buySel = router.interface.getFunction("buy")!.selector;
  await t.setAllowedCall(await router.getAddress(), buySel, true);
  await t.setBurnable(await token.getAddress(), true);
  await admin.sendTransaction({ to: await t.getAddress(), value: E("10") }); // simulated creator fees
  return { t, token, router, admin, operator, guardian, rando };
}

const buyData = (router: any, to: string) => router.interface.encodeFunctionData("buy", [to]);

describe("Treasury", () => {
  it("records fees received", async () => {
    const { t } = await setup();
    expect(await t.totalHypeReceived()).to.equal(E("10"));
  });

  it("operator can buy back and burn through an allowlisted call", async () => {
    const { t, token, router, operator } = await setup();
    const ta = await t.getAddress();
    await t.connect(operator).execute(await router.getAddress(), E("1"), buyData(router, ta));
    expect(await token.balanceOf(ta)).to.equal(E("1000"));
    await t.connect(operator).burn(await token.getAddress(), E("1000"));
    expect(await token.balanceOf(await t.DEAD())).to.equal(E("1000"));
    expect(await t.totalBurned(await token.getAddress())).to.equal(E("1000"));
  });

  it("blocks non-allowlisted calls", async () => {
    const { t, operator, rando } = await setup();
    await expect(t.connect(operator).execute(rando.address, E("1"), "0x")).to.be.revertedWithCustomError(t, "CallNotAllowed");
  });

  it("enforces per-call and daily limits, resetting after a day", async () => {
    const { t, router, operator } = await setup();
    const r = await router.getAddress(), ta = await t.getAddress();
    await expect(t.connect(operator).execute(r, E("3"), buyData(router, ta))).to.be.revertedWithCustomError(t, "PerCallLimit");
    await t.connect(operator).execute(r, E("2"), buyData(router, ta));
    await t.connect(operator).execute(r, E("2"), buyData(router, ta));
    await expect(t.connect(operator).execute(r, E("2"), buyData(router, ta))).to.be.revertedWithCustomError(t, "DailyLimit");
    await time.increase(86400);
    await t.connect(operator).execute(r, E("2"), buyData(router, ta));
  });

  it("only operator executes, only admin withdraws", async () => {
    const { t, router, rando, operator } = await setup();
    await expect(t.connect(rando).execute(await router.getAddress(), 0, "0x")).to.be.revertedWithCustomError(t, "AccessControlUnauthorizedAccount");
    await expect(t.connect(operator).withdraw(ethers.ZeroAddress, operator.address, E("1"))).to.be.revertedWithCustomError(t, "AccessControlUnauthorizedAccount");
  });

  it("guardian pauses, only admin unpauses", async () => {
    const { t, router, operator, guardian } = await setup();
    await t.connect(guardian).pause();
    await expect(t.connect(operator).execute(await router.getAddress(), 0, buyData(router, operator.address))).to.be.revertedWithCustomError(t, "EnforcedPause");
    await expect(t.connect(guardian).unpause()).to.be.revertedWithCustomError(t, "AccessControlUnauthorizedAccount");
    await t.unpause();
  });

  it("admin can withdraw HYPE", async () => {
    const { t, admin, rando } = await setup();
    await expect(t.connect(admin).withdraw(ethers.ZeroAddress, rando.address, E("1"))).to.changeEtherBalance(rando, E("1"));
  });
});
