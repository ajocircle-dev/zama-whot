"use client";

import { useCallback, useEffect, useState } from "react";
import { isAddress } from "ethers";
import { Status } from "@/lib/abi";
import { config } from "@/lib/config";
import { createGame, myGames, readGame, type GameView } from "@/lib/game";
import { ensureBotFunded, getBotWallet, useWallet } from "@/lib/wallet";
import { short } from "./Header";

const STATUS_TEXT: Record<number, string> = {
  [Status.Shuffling]: "Setting up",
  [Status.AwaitStartCard]: "Setting up",
  [Status.Playing]: "In play",
  [Status.AwaitPlayReveal]: "In play",
  [Status.AwaitScores]: "Counting",
  [Status.Finished]: "Finished",
};

export default function Lobby() {
  const w = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opponent, setOpponent] = useState("");
  const [joinId, setJoinId] = useState("");
  const [games, setGames] = useState<GameView[]>([]);

  const loadGames = useCallback(async () => {
    if (!w.address) return;
    try {
      const ids = (await myGames(w.address)).slice(0, 8);
      const views = await Promise.all(ids.map((id) => readGame(id)));
      setGames(views.filter((v): v is GameView => !!v));
    } catch {
      // The game list is a convenience; ignore RPC range or rate-limit errors.
    }
  }, [w.address]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadGames();
  }, [loadGames]);

  const start = async (kind: "solo" | "friend") => {
    if (!w.signer || !w.address) return;
    setError(null);
    try {
      let opp: string;
      if (kind === "solo") {
        opp = getBotWallet().address;
        setBusy("Funding the bot seat with a little testnet ETH (one transaction)");
        await ensureBotFunded(w.signer);
      } else {
        if (!isAddress(opponent)) throw new Error("Enter a valid opponent address (0x...)");
        opp = opponent;
      }
      setBusy("Creating the table (confirm in your wallet)");
      const id = await createGame(w.signer, opp);
      window.location.hash = `#/game/${id}`;
    } catch (e) {
      setError(((e as { shortMessage?: string }).shortMessage ?? (e as Error).message).slice(0, 300));
    } finally {
      setBusy(null);
    }
  };

  const join = () => {
    const n = Number(joinId);
    if (!Number.isInteger(n) || n < 1) return setError("Enter a game number");
    window.location.hash = `#/game/${n}`;
  };

  return (
    <div className="lobby">
      <h1 className="page-title">Lobby</h1>

      {!w.address ? (
        <section className="panel">
          <h2>Connect a wallet</h2>
          <p>
            You need a wallet on {config.chainName} to create or join a game. Reading your hand needs one signature and
            no gas.
          </p>
          <div className="cta-row">
            {config.network === "local" ? (
              <>
                <button className="btn btn-primary" onClick={() => w.connectDev(1)}>
                  Dev player 1
                </button>
                <button className="btn btn-ghost" onClick={() => w.connectDev(2)}>
                  Dev player 2
                </button>
              </>
            ) : null}
            <button className="btn btn-primary" onClick={w.connectInjected} disabled={w.connecting}>
              {w.connecting ? "Connecting…" : "Connect browser wallet"}
            </button>
          </div>
          {!w.hasInjected && config.network === "sepolia" ? (
            <p className="fine">
              No wallet detected. MetaMask, Rabby and Coinbase Wallet all work. Mobile: open this page in the wallet app
              browser.
            </p>
          ) : null}
          {w.error ? <p className="error">{w.error}</p> : null}
        </section>
      ) : (
        <>
          <div className="grid-2">
            <section className="panel">
              <h2>Play the bot</h2>
              <p>
                A second wallet in this browser takes the other seat. It decrypts its own hand and plays through the
                same contract calls as a person. No special access.
              </p>
              <p className="fine">
                Needs a little testnet ETH: about {config.botFunding} ETH is sent to the bot wallet once, plus gas for
                your own moves. Setup takes 6 transactions.
              </p>
              <button className="btn btn-primary btn-lg" disabled={!!busy} onClick={() => start("solo")}>
                Start solo game
              </button>
            </section>
            <section className="panel">
              <h2>Play a friend</h2>
              <p>Enter their wallet address. They open this page, connect, and join with the game number.</p>
              <input
                className="input"
                placeholder="Opponent address 0x…"
                value={opponent}
                onChange={(e) => setOpponent(e.target.value.trim())}
                spellCheck={false}
              />
              <button className="btn btn-primary" disabled={!!busy} onClick={() => start("friend")}>
                Create game
              </button>
            </section>
          </div>

          <section className="panel">
            <h2>Join or watch a game</h2>
            <div className="row">
              <input
                className="input short"
                placeholder="Game number"
                inputMode="numeric"
                value={joinId}
                onChange={(e) => setJoinId(e.target.value.replace(/\D/g, ""))}
                onKeyDown={(e) => e.key === "Enter" && join()}
              />
              <button className="btn btn-ghost" onClick={join}>
                Open
              </button>
            </div>
          </section>

          <section className="panel">
            <h2>Your games</h2>
            {games.length === 0 ? (
              <p className="fine">Nothing yet. Start a solo game above.</p>
            ) : (
              <ul className="game-list">
                {games.map((g) => (
                  <li key={g.id}>
                    <a href={`#/game/${g.id}`}>
                      <b>Game {g.id}</b>
                      <span>{STATUS_TEXT[g.status]}</span>
                      <span className="fine">
                        {short(g.players[0])} vs {short(g.players[1])}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {busy ? (
        <div className="toast toast-busy">
          <span className="spinner" /> {busy}
        </div>
      ) : null}
      {error ? (
        <div className="toast toast-error" onClick={() => setError(null)}>
          {error}
        </div>
      ) : null}
    </div>
  );
}
