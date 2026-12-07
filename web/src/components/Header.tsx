"use client";

import { config } from "@/lib/config";
import { useWallet } from "@/lib/wallet";

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export default function Header() {
  const w = useWallet();
  return (
    <header className="header">
      <a className="brand" href="#/">
        <span className="brand-mark">W</span>
        <span>
          Confidential <b>Whot</b>
        </span>
      </a>
      <nav className="nav">
        <span className={`net net-${config.network}`}>
          {config.network === "local" ? "Local dev chain" : "Sepolia testnet"}
        </span>
        <a href="#/lobby" className="btn btn-ghost">
          Play
        </a>
        {w.address ? (
          <button className="btn btn-ghost" onClick={w.disconnect} title="Disconnect">
            {short(w.address)}
          </button>
        ) : null}
      </nav>
    </header>
  );
}
