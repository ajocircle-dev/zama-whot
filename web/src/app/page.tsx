"use client";

import { useEffect, useState } from "react";
import { WalletProvider } from "@/lib/wallet";
import Header from "@/components/Header";
import Landing from "@/components/Landing";
import Lobby from "@/components/Lobby";
import Table from "@/components/Table";
import { config, configured } from "@/lib/config";

type Route = { name: "landing" } | { name: "lobby" } | { name: "game"; id: number };

function parse(hash: string): Route {
  const m = hash.match(/^#\/game\/(\d+)/);
  if (m) return { name: "game", id: Number(m[1]) };
  if (hash.startsWith("#/lobby")) return { name: "lobby" };
  return { name: "landing" };
}

export default function Page() {
  const [route, setRoute] = useState<Route>({ name: "landing" });

  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  return (
    <WalletProvider>
      <Header />
      <main className="main">
        {!configured && route.name !== "landing" ? (
          <section className="panel notice">
            <h2>Contract not configured</h2>
            <p>
              This build has no game contract address yet. Set <code>NEXT_PUBLIC_WHOT_ADDRESS</code> for{" "}
              {config.chainName} and rebuild.
            </p>
          </section>
        ) : route.name === "landing" ? (
          <Landing />
        ) : route.name === "lobby" ? (
          <Lobby />
        ) : (
          <Table key={route.id} id={route.id} />
        )}
      </main>
      <footer className="footer">
        <span>
          Testnet only. Built for the Zama Developer Program, Confidential Gaming. Cards are drawn in SVG, no tracking,
          no accounts.
        </span>
      </footer>
    </WalletProvider>
  );
}
