import { ethers, network } from "hardhat";

const MONTRA_HOOK = "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec";

async function main() {
  const { ADMIN_SAFE, OPERATOR, GUARDIAN, TREASURY, ROUND_SECONDS = "900", VETO_DELAY = "300" } = process.env;
  if (!ADMIN_SAFE || !OPERATOR || !GUARDIAN || !TREASURY) throw new Error("Set ADMIN_SAFE, OPERATOR, GUARDIAN, TREASURY");
  const [deployer] = await ethers.getSigners();
  console.log(`deployer ${deployer.address} balance ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} HYPE`);

  const pool = await (await ethers.getContractFactory("PrizePool")).deploy(ADMIN_SAFE, OPERATOR, GUARDIAN, BigInt(ROUND_SECONDS), BigInt(VETO_DELAY));
  await pool.waitForDeployment();
  console.log(`PrizePool on ${network.name}: ${await pool.getAddress()}`);

  const splitter = await (await ethers.getContractFactory("FeeSplitter")).deploy(MONTRA_HOOK, TREASURY, await pool.getAddress(), ADMIN_SAFE);
  await splitter.waitForDeployment();
  console.log(`FeeSplitter on ${network.name}: ${await splitter.getAddress()}`);
  console.log("Launch the token with creator fees -> FeeSplitter, then admin calls FeeSplitter.setPoolId(poolId).");
}

main().catch((e) => { console.error(e); process.exit(1); });
