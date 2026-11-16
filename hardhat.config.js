require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
require("@nomicfoundation/hardhat-verify");

const fs = require("fs");

let deployerKey = "";
try {
  deployerKey = JSON.parse(fs.readFileSync(".deployer.json", "utf8")).privateKey;
} catch (e) {
  // local-only: no deployer key needed for `npx hardhat test`
}

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.20",
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    hardhat: {},
    aevum: {
      url: "https://rpc-test.qday.info",
      chainId: 44005,
      accounts: deployerKey ? [deployerKey] : [],
    },
  },
  etherscan: {
    apiKey: { aevum: "none" }, // Blockscout does not need a key
    customChains: [
      {
        network: "aevum",
        chainId: 44005,
        urls: {
          apiURL: "https://explorer-test.qday.info/api",
          browserURL: "https://explorer-test.qday.info",
        },
      },
    ],
  },
};
