import { ethers, network } from "hardhat";
// A separate FeeSplitter for a test coin, so the production splitter's one-time pool id stays free.
async function main() {
  const s = await (await ethers.getContractFactory("FeeSplitter")).deploy(
    "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec", "0x8e309Ae10d93c8091dc11C09749dBc5F8A3810Aa",
    "0xD7155ce9fa3f483E9C617074264Ec563864e88c2", process.env.ADMIN_SAFE!);
  await s.waitForDeployment();
  console.log(`Test FeeSplitter on ${network.name}: ${await s.getAddress()}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
