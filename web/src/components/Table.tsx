"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DRAW_RESULT, Status } from "@/lib/abi";
import { describeCard, isWhot, numberOf, shapeOf, SHAPES } from "@/lib/cards";
import { config } from "@/lib/config";
import {
  NeedShape,
  botStep,
  claimTimeout,
  drawFromMarket,
  finishPlay,
  finishScores,
  legalSlots,
  playSlot,
  readGame,
  readHand,
  readLog,
  seatOf,
  setupProgress,
  setupStep,
  type GameView,
  type LogEntry,
  type PlayStage,
} from "@/lib/game";
import { getBotWallet, hasBotWallet, useWallet } from "@/lib/wallet";
import CardView, { ShapeBadge } from "./CardView";
import { short } from "./Header";

const STAGE_TEXT: Record<PlayStage, string> = {
  encrypting: "Encrypting your move",
  sending: "Sending your move on chain",
  waiting: "Waiting for Zama's decryption service to confirm the result",
  confirming: "Confirming the move on chain",
};

const errText = (e: unknown) =>
  ((e as { shortMessage?: string }).shortMessage ?? (e as Error).message ?? "Something went wrong").slice(0, 280);

function useCompact() {
  const [c, setC] = useState(false);
  useEffect(() => {
    const on = () => setC(window.innerWidth < 640);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return c;
}

export default function Table({ id }: { id: number }) {
  const w = useWallet();
  const compact = useCompact();
  const [game, setGame] = useState<GameView | null | undefined>(undefined);
  const [hand, setHand] = useState<number[] | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ slot: number } | null>(null);
  const [autoSetup, setAutoSetup] = useState(true);
  const [unlocked, setUnlocked] = useState(false);
  const [botThinking, setBotThinking] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const working = useRef(false);
  const botWorking = useRef(false);
  const sig = useRef("");
  const handLoaded = useRef(false);
  const handLoading = useRef(false);

  const seat = game ? seatOf(game, w.address) : -1;
  const botAddress = useMemo(
    () => (typeof window !== "undefined" && hasBotWallet() ? getBotWallet().address : null),
    [],
  );
  const opp = game && seat >= 0 ? game.players[1 - seat] : null;
  const solo = !!(opp && botAddress && opp.toLowerCase() === botAddress.toLowerCase());
  const myTurn = !!game && seat >= 0 && game.turn === seat;

  const refresh = useCallback(async () => {
    try {
      const g = await readGame(id);
      setGame(g);
      setNowSec(Math.floor(Date.now() / 1000));
      if (!g) return;
      const s = `${g.status}-${g.turn}-${g.handCount.join(",")}-${g.deckTop}-${g.layersDone}`;
      const changed = s !== sig.current;
      if (changed) {
        sig.current = s;
        readLog(id).then(setLog, () => undefined);
      }
      const mySeat = seatOf(g, w.address);
      const canRead = mySeat >= 0 && w.signer && w.address && unlocked && g.status >= Status.Playing;
      if (canRead && (changed || !handLoaded.current) && !handLoading.current) {
        handLoading.current = true;
        readHand(id, mySeat, w.signer!, w.address!)
          .then((h) => {
            handLoaded.current = true;
            setHand(h);
          })
          .catch((e) => setError(errText(e)))
          .finally(() => {
            handLoading.current = false;
          });
      }
    } catch (e) {
      setError(errText(e));
    }
  }, [id, w.address, w.signer, unlocked]);

  useEffect(() => {
    // Polling the chain on mount is the point of this effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  // Local dev wallets are not a real user, so unlock automatically. Real wallets sign once on click.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (w.kind === "dev") setUnlocked(true);
  }, [w.kind]);

  const unlock = useCallback(async () => {
    if (!game || seat < 0 || !w.signer || !w.address) return;
    setError(null);
    try {
      setBusy("Sign the message in your wallet to unlock your hand (no gas)");
      const h = await readHand(id, seat, w.signer, w.address);
      setHand(h);
      handLoaded.current = true;
      setUnlocked(true);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  }, [game, seat, w.signer, w.address, id]);

  const run = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      if (working.current) return;
      working.current = true;
      setError(null);
      setBusy(label);
      try {
        await fn();
      } catch (e) {
        if (e instanceof NeedShape) setPicker({ slot: -1 });
        else setError(errText(e));
      } finally {
        // Let the public RPC catch up before the next action, then reload the hand.
        await new Promise((r) => setTimeout(r, 4000));
        working.current = false;
        setBusy(null);
        sig.current = "";
        handLoaded.current = false;
        void refresh();
      }
    },
    [refresh],
  );

  // Setup is driven by the host (seat 0). A second human can help with the button below.
  useEffect(() => {
    if (!game || !w.signer || seat !== 0 || !autoSetup) return;
    if (game.status !== Status.Shuffling && game.status !== Status.AwaitStartCard) return;
    if (working.current) return;
    void run("Setting up the table", async () => {
      try {
        const ok = await setupStep(id, w.signer!);
        if (!ok) return;
      } catch (e) {
        setAutoSetup(false);
        throw e;
      }
    });
  }, [game, w.signer, seat, autoSetup, id, run]);

  // Market ran out: reveal the two hand totals.
  useEffect(() => {
    if (!game || !w.signer || seat !== 0 || game.status !== Status.AwaitScores || working.current) return;
    void run("Revealing the hand totals", () => finishScores(id, w.signer!));
  }, [game, w.signer, seat, id, run]);

  // Solo mode: the bot seat plays when it is its turn.
  useEffect(() => {
    if (!solo || !game || seat < 0) return;
    const botSeat = 1 - seat;
    const botTurn = game.turn === botSeat && (game.status === Status.Playing || game.status === Status.AwaitPlayReveal);
    if (!botTurn || botWorking.current) return;
    const bot = getBotWallet();
    // The flag is only set once the timer fires, so a re-render during the short pause cannot
    // leave the bot stuck.
    const t = setTimeout(() => {
      if (botWorking.current) return;
      botWorking.current = true;
      setBotThinking(true);
      botStep(id, bot, bot.address)
        .catch((e) => setError(`Bot: ${errText(e)}`))
        .finally(() => {
          botWorking.current = false;
          setBotThinking(false);
          sig.current = "";
          void refresh();
        });
    }, 900);
    return () => clearTimeout(t);
  }, [solo, game, seat, id, refresh]);

  const top = game?.top;
  const legal = useMemo(() => (hand && top ? legalSlots(hand, top) : []), [hand, top]);
  const cardW = compact ? 62 : 88;

  const onPlay = (slot: number, shape?: number) => {
    if (!w.signer || !w.address) return;
    const card = hand?.[slot] ?? 0;
    if (isWhot(card) && !shape) return setPicker({ slot });
    void run("Playing your card", async () => {
      await playSlot(id, w.signer!, w.address!, slot, shape ?? 0, (s) => setBusy(STAGE_TEXT[s]));
    });
  };

  const onShape = (shape: number) => {
    const p = picker;
    setPicker(null);
    if (!p || !w.signer) return;
    if (p.slot >= 0) return onPlay(p.slot, shape);
    void run("Finishing your move", async () => {
      await finishPlay(id, w.signer!, shape, (s) => setBusy(STAGE_TEXT[s]));
    });
  };

  if (game === undefined) {
    return (
      <div className="table-wrap">
        <p className="center">
          <span className="spinner" /> Loading game {id}…
        </p>
      </div>
    );
  }
  if (game === null) {
    return (
      <div className="table-wrap">
        <section className="panel notice">
          <h2>Game {id} not found</h2>
          <p>
            No game with that number on {config.chainName}. <a href="#/lobby">Back to the lobby</a>
          </p>
        </section>
      </div>
    );
  }

  const setupDone = game.status >= Status.Playing;
  const prog = setupProgress(game);
  const remaining = 54 - game.deckTop;
  const oppSeat = seat >= 0 ? 1 - seat : 1;
  const mySeat = seat >= 0 ? seat : 0;
  const oppName = solo ? "Bot" : opp ? short(opp) : short(game.players[oppSeat]);
  const canDraw = myTurn && game.status === Status.Playing && !busy && !picker;
  const pendingMine = myTurn && game.status === Status.AwaitPlayReveal && !busy;
  const timedOut = !myTurn && seat >= 0 && nowSec > game.lastAction + 3600 && game.status <= Status.AwaitPlayReveal;

  const shown = (hand ?? [])
    .map((card, slot) => ({ card, slot }))
    .filter((x) => x.card !== 0)
    .sort((a, b) => shapeOf(a.card) - shapeOf(b.card) || numberOf(a.card) - numberOf(b.card));

  const topCard = top ? top.shape * 32 + top.number : 0;

  return (
    <div className="table-wrap">
      <div className="table-bar">
        <span>
          Game {game.id} {solo ? "· vs bot" : ""}
        </span>
        <span className="fine">{seat < 0 ? "Spectating" : `You are seat ${seat + 1}`}</span>
      </div>

      {!setupDone ? (
        <section className="panel setup">
          <h2>Setting up the table</h2>
          <p>
            The deck is shuffled under encryption, so nobody knows the order. That takes {prog.total} short
            transactions.
          </p>
          <div
            className="progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={prog.total}
            aria-valuenow={prog.done}
          >
            <div className="progress-bar" style={{ width: `${(prog.done / prog.total) * 100}%` }} />
          </div>
          <p className="progress-label">
            Step {Math.min(prog.done + 1, prog.total)} of {prog.total}: {prog.label}
          </p>
          {seat === 0 && !autoSetup && !busy ? (
            <button
              className="btn btn-primary"
              onClick={() => {
                setError(null);
                setAutoSetup(true);
              }}
            >
              Continue setup
            </button>
          ) : null}
          {seat === 1 ? (
            <p className="fine">
              Waiting for the host to finish setup.{" "}
              <button
                className="linklike"
                disabled={!!busy}
                onClick={() =>
                  run("Helping with setup", async () => void (w.signer && (await setupStep(id, w.signer))))
                }
              >
                Help finish
              </button>
            </p>
          ) : null}
          {seat < 0 ? <p className="fine">Connect a wallet that is a player to take part.</p> : null}
        </section>
      ) : (
        <div className="felt">
          <div className="opp">
            <div className={`player-tag ${game.turn === oppSeat && game.status < Status.AwaitScores ? "active" : ""}`}>
              <span className="avatar">{solo ? "🤖" : "👤"}</span>
              <span>
                {oppName} <b>{game.handCount[oppSeat]}</b> cards
              </span>
              {botThinking ? <span className="fine">thinking…</span> : null}
            </div>
            <div className="fan-row">
              {Array.from({ length: Math.min(game.handCount[oppSeat], 12) }).map((_, i) => (
                <div key={i} className="fan-card" style={{ marginLeft: i === 0 ? 0 : -(cardW * 0.62) }}>
                  <CardView card={0} width={cardW * 0.7} />
                </div>
              ))}
            </div>
          </div>

          <div className="center-row">
            <div className="pile">
              <button
                className={`market ${canDraw ? "market-ready" : ""}`}
                disabled={!canDraw}
                onClick={() => run("Going to market", () => drawFromMarket(id, w.signer!))}
                aria-label="Go to market and draw a card"
              >
                <CardView card={0} width={cardW} />
                <span className="pile-count">{remaining}</span>
              </button>
              <small>{canDraw ? "Go to market" : "Market"}</small>
            </div>
            <div className="pile">
              {top?.any ? (
                <>
                  <CardView card={topCard} width={cardW * 1.15} />
                  <small>Start card is Whot: play anything</small>
                </>
              ) : (
                <>
                  <CardView card={topCard} width={cardW * 1.15} />
                  <small className="called">
                    {top && isWhot(topCard) ? (
                      <>
                        Called: <ShapeBadge shape={top.shape} size={22} /> {SHAPES[top.shape]}
                      </>
                    ) : (
                      "Top card"
                    )}
                  </small>
                </>
              )}
            </div>
          </div>

          <div className="turn-banner">
            {game.status === Status.Finished
              ? "Game over"
              : game.status === Status.AwaitScores
                ? "Market is empty: revealing the hand totals"
                : seat < 0
                  ? `Seat ${game.turn + 1} to play`
                  : myTurn
                    ? pendingMine
                      ? "Your move is waiting to be confirmed"
                      : "Your turn: play a highlighted card or go to market"
                    : solo
                      ? "Bot's turn"
                      : "Opponent's turn"}
          </div>

          {pendingMine ? (
            <div className="center">
              <button
                className="btn btn-primary"
                onClick={() =>
                  run(
                    "Finishing your move",
                    async () => void (await finishPlay(id, w.signer!, 0, (s) => setBusy(STAGE_TEXT[s]))),
                  )
                }
              >
                Finish my move
              </button>
            </div>
          ) : null}

          {timedOut ? (
            <div className="center">
              <button
                className="btn btn-ghost"
                onClick={() => run("Claiming the win", () => claimTimeout(id, w.signer!))}
              >
                Opponent stalled for over an hour: claim the win
              </button>
            </div>
          ) : null}

          {seat >= 0 ? (
            <div className="me">
              <div className={`player-tag ${myTurn ? "active" : ""}`}>
                <span className="avatar">🙂</span>
                <span>
                  You <b>{game.handCount[mySeat]}</b> cards
                </span>
              </div>
              {!unlocked || hand === null ? (
                <div className="locked">
                  <div className="fan-row">
                    {Array.from({ length: Math.min(game.handCount[mySeat], 10) }).map((_, i) => (
                      <div key={i} className="fan-card" style={{ marginLeft: i === 0 ? 0 : -(cardW * 0.55) }}>
                        <CardView card={0} width={cardW} />
                      </div>
                    ))}
                  </div>
                  {!busy ? (
                    <button className="btn btn-primary" onClick={unlock}>
                      Unlock my hand
                    </button>
                  ) : null}
                  <p className="fine">One signature, no gas. Only your wallet can decrypt these cards.</p>
                </div>
              ) : (
                <div className="hand" aria-label="Your hand">
                  {shown.map(({ card, slot }) => {
                    const ok = legal[slot];
                    return (
                      <div key={slot} className="hand-card" style={{ marginLeft: compact ? -22 : -14 }}>
                        <CardView
                          card={card}
                          width={cardW}
                          glow={myTurn && game.status === Status.Playing ? (ok ? "legal" : "dim") : null}
                          onClick={
                            myTurn && game.status === Status.Playing && ok && !busy ? () => onPlay(slot) : undefined
                          }
                          label={describeCard(card)}
                        />
                      </div>
                    );
                  })}
                  {shown.length === 0 ? <p className="fine">Your hand is empty.</p> : null}
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {log.length > 0 ? (
        <section className="panel log">
          <h3>Table log (public)</h3>
          <ul>
            {[...log]
              .reverse()
              .slice(0, 10)
              .map((e) => (
                <li key={e.key}>{logText(e, seat, solo)}</li>
              ))}
          </ul>
          <p className="fine">
            Contract{" "}
            {config.explorer ? (
              <a href={`${config.explorer}/address/${config.contract}`} target="_blank" rel="noreferrer">
                {short(config.contract)}
              </a>
            ) : (
              short(config.contract)
            )}
            . Every shuffle, deal and play is checkable on chain.
          </p>
        </section>
      ) : null}

      {picker ? (
        <div className="modal" role="dialog" aria-label="Call a shape">
          <div className="modal-card">
            <h3>Whot! Call a shape</h3>
            <p className="fine">Your opponent must follow this shape or play another Whot 20.</p>
            <div className="shape-row">
              {[1, 2, 3, 4, 5].map((s) => (
                <button key={s} className="shape-btn" onClick={() => onShape(s)} aria-label={`Call ${SHAPES[s]}`}>
                  <ShapeBadge shape={s} size={52} />
                  <span>{SHAPES[s]}</span>
                </button>
              ))}
            </div>
            <button className="btn btn-ghost" onClick={() => setPicker(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {game.status === Status.Finished ? <Result game={game} log={log} seat={seat} solo={solo} /> : null}

      {busy ? (
        <div className="toast toast-busy" role="status">
          <span className="spinner" /> {busy}
        </div>
      ) : null}
      {error ? (
        <div className="toast toast-error" role="alert" onClick={() => setError(null)}>
          {error} <small>(tap to dismiss)</small>
        </div>
      ) : null}
    </div>
  );
}

function logText(e: LogEntry, seat: number, solo: boolean): string {
  const who = (s?: number) => (s === seat ? "You" : solo ? "Bot" : `Seat ${(s ?? 0) + 1}`);
  switch (e.kind) {
    case "start":
      return `Start card: ${describeCard(e.card!)}`;
    case "played":
      return `${who(e.seat)} played ${describeCard(e.card!)}${e.declaredShape ? ` and called ${SHAPES[e.declaredShape]}` : ""}`;
    case "illegal":
      return `${who(e.seat)} tried a card that did not match and went to market`;
    case "drawn":
      return `${who(e.seat)} drew ${e.count} card${e.count === 1 ? "" : "s"}`;
    case "market":
      return "The market ran out";
    case "scores":
      return `Hand totals revealed: ${e.scores![0]} and ${e.scores![1]}`;
    default:
      return e.winner === DRAW_RESULT ? "Game over: a draw" : `Game over: seat ${e.winner! + 1} wins`;
  }
}

function Result({ game, log, seat, solo }: { game: GameView; log: LogEntry[]; seat: number; solo: boolean }) {
  const draw = game.winner === DRAW_RESULT;
  const iWon = seat >= 0 && game.winner === seat;
  const scores = log.find((e) => e.kind === "scores")?.scores;
  const emptied = !draw && game.handCount[game.winner] === 0;
  const title = draw
    ? "A draw"
    : seat < 0
      ? `Seat ${game.winner + 1} wins`
      : iWon
        ? "You win!"
        : solo
          ? "The bot wins"
          : "Your opponent wins";
  const reason = draw
    ? "Both hand totals were equal."
    : emptied
      ? "Emptied their hand first."
      : scores
        ? "The market ran out and the lower hand total won."
        : "The other player ran out of time.";
  return (
    <div className="modal" role="dialog" aria-label="Result">
      <div className="modal-card result">
        <p className="eyebrow">{draw ? "Honours even" : iWon ? "Well played" : "Game over"}</p>
        <h2>{title}</h2>
        <p>{reason}</p>
        {scores ? (
          <p className="scores">
            Revealed hand totals: seat 1 = <b>{scores[0]}</b>, seat 2 = <b>{scores[1]}</b>. Only these two numbers were
            decrypted, never the cards.
          </p>
        ) : (
          <p className="fine">
            Cards left: seat 1 = {game.handCount[0]}, seat 2 = {game.handCount[1]}. Unplayed cards were never revealed.
          </p>
        )}
        <div className="cta-row">
          <a className="btn btn-primary" href="#/lobby">
            {solo ? "Play again" : "Back to the lobby"}
          </a>
          <a className="btn btn-ghost" href="#/">
            How it works
          </a>
        </div>
      </div>
    </div>
  );
}
