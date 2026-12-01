import { ethers, network } from "hardhat";

async function main() {
  const { ADMIN_SAFE, OPERATOR, GUARDIAN, ROUND_SECONDS = "900", MAX_POT_PER_ROUND = "2", DAILY_PAYOUT_LIMIT = "20" } = process.env;
  if (!ADMIN_SAFE || !OPERATOR || !GUARDIAN) throw new Error("Set ADMIN_SAFE, OPERATOR, GUARDIAN in .env");
  const [deployer] = await ethers.getSigners();
  console.log(`deployer ${deployer.address} balance ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} HYPE`);
  const pool = await (await ethers.getContractFactory("PrizePool")).deploy(
    ADMIN_SAFE, OPERATOR, GUARDIAN, BigInt(ROUND_SECONDS), ethers.parseEther(MAX_POT_PER_ROUND), ethers.parseEther(DAILY_PAYOUT_LIMIT),
  );
  await pool.waitForDeployment();
  console.log(`PrizePool deployed on ${network.name}: ${await pool.getAddress()}`);
  console.log(`fund() selector: ${pool.interface.getFunction("fund")!.selector}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
