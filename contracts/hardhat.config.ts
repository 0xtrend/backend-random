import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import "dotenv/config";

const accounts = process.env.DEPLOYER_KEY ? [process.env.DEPLOYER_KEY] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" },
  },
  networks: {
    // FORK=1 npx hardhat run scripts/fork-check.ts : runs against a local copy of Elysium mainnet
    hardhat: process.env.FORK
      ? {
          chainId: 99901,
          forking: { url: process.env.ELYSIUM_RPC_URL || "https://rpc.elysium.kinetiq.xyz", ...(process.env.FORK_BLOCK ? { blockNumber: Number(process.env.FORK_BLOCK) } : {}) },
          chains: { 99901: { hardforkHistory: { cancun: 0 } } },
        }
      : {},
    elysium: {
      url: process.env.ELYSIUM_RPC_URL || "https://rpc.elysium.kinetiq.xyz",
      chainId: 99901,
      accounts,
    },
    elysiumTestnet: {
      url: process.env.ELYSIUM_TESTNET_RPC_URL || "https://testnet-rpc.elysium.kinetiq.xyz",
      chainId: 99801,
      accounts,
    },
  },
  // Contract verification on the Elysium Blockscout explorer (no API key needed; placeholder only)
  etherscan: {
    apiKey: { elysium: "blockscout" },
    customChains: [
      { network: "elysium", chainId: 99901, urls: { apiURL: "https://elysium.kinetiq.xyz/api/verify", browserURL: "https://elysium.kinetiq.xyz" } },
    ],
  },
  sourcify: { enabled: false },
};

export default config;
