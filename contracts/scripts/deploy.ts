import { ethers, network } from "hardhat";

async function main() {
  const { ADMIN_SAFE, OPERATOR, GUARDIAN, DAILY_HYPE_LIMIT = "10", MAX_HYPE_PER_CALL = "2" } = process.env;
  if (!ADMIN_SAFE || !OPERATOR || !GUARDIAN) throw new Error("Set ADMIN_SAFE, OPERATOR, GUARDIAN in .env");

  const Treasury = await ethers.getContractFactory("Treasury");
  const t = await Treasury.deploy(
    ADMIN_SAFE,
    OPERATOR,
    GUARDIAN,
    ethers.parseEther(MAX_HYPE_PER_CALL),
    ethers.parseEther(DAILY_HYPE_LIMIT),
  );
  await t.waitForDeployment();
  console.log(`Treasury deployed on ${network.name}: ${await t.getAddress()}`);
  console.log("Next: set this address as the Montra creator-fee recipient ('Another address') at launch,");
  console.log("then from the Safe: setAllowedCall(montraClaim/router, selector, true), setBurnable(token, true).");
}

main().catch((e) => { console.error(e); process.exit(1); });
