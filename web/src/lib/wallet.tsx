"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { BrowserProvider, HDNodeWallet, Mnemonic, Wallet, parseEther, type Signer } from "ethers";
import { config } from "./config";
import { forgetPermit } from "./fhe";
import { getReadProvider } from "./game";

type Eip1193 = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, cb: (...a: unknown[]) => void): void;
};

export type WalletState = {
  address: string | null;
  signer: Signer | null;
  kind: "injected" | "dev" | null;
  connecting: boolean;
  error: string | null;
  hasInjected: boolean;
  connectInjected(): Promise<void>;
  connectDev(index: number): void;
  disconnect(): void;
};

const Ctx = createContext<WalletState | null>(null);

// The public default hardhat mnemonic: local development accounts only, never a live network.
const DEV_MNEMONIC = "test test test test test test test test test test test junk";
export function devWallet(index: number) {
  const m = Mnemonic.fromPhrase(DEV_MNEMONIC);
  return HDNodeWallet.fromMnemonic(m, `m/44'/60'/0'/0/${index}`).connect(getReadProvider());
}

function eth(): Eip1193 | undefined {
  return typeof window === "undefined" ? undefined : (window as unknown as { ethereum?: Eip1193 }).ethereum;
}

async function ensureChain(e: Eip1193) {
  const hex = "0x" + config.chainId.toString(16);
  try {
    await e.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code === 4902 && config.network === "sepolia") {
      await e.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: hex,
            chainName: "Sepolia",
            nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
            rpcUrls: [config.rpcUrl],
            blockExplorerUrls: ["https://sepolia.etherscan.io"],
          },
        ],
      });
    } else {
      throw err;
    }
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [signer, setSigner] = useState<Signer | null>(null);
  const [kind, setKind] = useState<WalletState["kind"]>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connectDev = useCallback((index: number) => {
    const w = devWallet(index);
    setSigner(w);
    setAddress(w.address);
    setKind("dev");
    setError(null);
    localStorage.setItem("whot.wallet", `dev:${index}`);
  }, []);

  const connectInjected = useCallback(async () => {
    const e = eth();
    if (!e) {
      setError("No browser wallet found. Install MetaMask, Rabby or another EIP-1193 wallet.");
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      await e.request({ method: "eth_requestAccounts" });
      await ensureChain(e);
      const provider = new BrowserProvider(e as never);
      const s = await provider.getSigner();
      setSigner(s);
      setAddress(await s.getAddress());
      setKind("injected");
      localStorage.setItem("whot.wallet", "injected");
    } catch (err) {
      setError((err as Error).message ?? "Wallet connection failed");
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    if (address) forgetPermit(address);
    setSigner(null);
    setAddress(null);
    setKind(null);
    localStorage.removeItem("whot.wallet");
  }, [address]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const acct = params.get("acct");
    const saved = localStorage.getItem("whot.wallet");
    if (config.network === "local" && (acct || saved?.startsWith("dev:"))) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      connectDev(Number(acct ?? saved!.split(":")[1]));
    } else if (saved === "injected" && eth()) {
      void connectInjected();
    }
    const e = eth();
    e?.on?.("accountsChanged", () => window.location.reload());
    e?.on?.("chainChanged", () => window.location.reload());
  }, [connectDev, connectInjected]);

  const hasInjected = typeof window !== "undefined" && !!eth();
  const value = useMemo(
    () => ({ address, signer, kind, connecting, error, hasInjected, connectInjected, connectDev, disconnect }),
    [address, signer, kind, connecting, error, hasInjected, connectInjected, connectDev, disconnect],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error("WalletProvider missing");
  return v;
}

// ---------------------------------------------------------------------------------------------
// Solo mode: a burner wallet in this browser plays the second seat.
// ---------------------------------------------------------------------------------------------

const BOT_KEY = "whot.bot.key";

export function getBotWallet(): Wallet {
  let key = localStorage.getItem(BOT_KEY);
  if (!key) {
    key = Wallet.createRandom().privateKey;
    localStorage.setItem(BOT_KEY, key);
  }
  return new Wallet(key, getReadProvider());
}

export function hasBotWallet(): boolean {
  return !!localStorage.getItem(BOT_KEY);
}

export async function ensureBotFunded(player: Signer): Promise<void> {
  const bot = getBotWallet();
  const want = parseEther(config.botFunding);
  const have = await getReadProvider().getBalance(bot.address);
  if (have >= want / 2n) return;
  await (await player.sendTransaction({ to: bot.address, value: want - have })).wait();
}
