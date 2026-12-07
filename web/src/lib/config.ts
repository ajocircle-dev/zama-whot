export type NetworkName = "sepolia" | "local";

export type AppConfig = {
  network: NetworkName;
  chainId: number;
  chainName: string;
  rpcUrl: string;
  contract: string;
  deployBlock: number;
  botFunding: string;
  devRelayer: string;
  explorer: string | null;
};

// NEXT_PUBLIC_* values are inlined at build time, so each must be read by its literal name.
const network = (process.env.NEXT_PUBLIC_NETWORK === "local" ? "local" : "sepolia") as NetworkName;

export const config: AppConfig = {
  network,
  chainId: network === "local" ? 31337 : 11155111,
  chainName: network === "local" ? "Local Hardhat" : "Sepolia",
  rpcUrl:
    process.env.NEXT_PUBLIC_RPC_URL ||
    (network === "local" ? "http://127.0.0.1:8545" : "https://ethereum-sepolia-rpc.publicnode.com"),
  contract: process.env.NEXT_PUBLIC_WHOT_ADDRESS || "",
  deployBlock: Number(process.env.NEXT_PUBLIC_DEPLOY_BLOCK || 0),
  botFunding: process.env.NEXT_PUBLIC_BOT_FUNDING || "0.02",
  devRelayer: process.env.NEXT_PUBLIC_DEV_RELAYER || "http://127.0.0.1:8546",
  explorer: network === "sepolia" ? "https://sepolia.etherscan.io" : null,
};

export const configured = /^0x[0-9a-fA-F]{40}$/.test(config.contract);
