import { Contract, JsonRpcProvider, type Signer } from "ethers";
import { WHOT_ABI, Status, DECK_LAYERS, LAYERS_PER_TX } from "./abi";
import { config } from "./config";
import { encryptSlot, publicReveal, publicRevealMany, userDecrypt } from "./fhe";
import { chooseMove, isLegal, numberOf, shapeOf, type Top } from "./strategy";

export type GameView = {
  id: number;
  players: [string, string];
  status: Status;
  turn: number;
  layersDone: number;
  deckTop: number;
  top: Top;
  handCount: [number, number];
  winner: number;
  lastAction: number;
};

export type LogEntry = {
  key: string;
  kind: "start" | "played" | "illegal" | "drawn" | "market" | "scores" | "over";
  seat?: number;
  card?: number;
  declaredShape?: number;
  count?: number;
  scores?: [number, number];
  winner?: number;
};

let readProvider: JsonRpcProvider | null = null;
export function getReadProvider() {
  if (!readProvider)
    readProvider = new JsonRpcProvider(config.rpcUrl, config.chainId, { staticNetwork: true, cacheTimeout: -1 });
  return readProvider;
}

export function readContract() {
  return new Contract(config.contract, WHOT_ABI, getReadProvider());
}

function writeContract(signer: Signer) {
  return new Contract(config.contract, WHOT_ABI, signer);
}

export async function readGame(id: number): Promise<GameView | null> {
  const c = readContract();
  const g = await c.getGame(id);
  if (Number(g.status) === Status.None) return null;
  return {
    id,
    players: [g.players[0], g.players[1]],
    status: Number(g.status),
    turn: Number(g.turn),
    layersDone: Number(g.shuffleLayersDone),
    deckTop: Number(g.deckTop),
    top: { shape: Number(g.topShape), number: Number(g.topNumber), any: g.topAny },
    handCount: [Number(g.handCount[0]), Number(g.handCount[1])],
    winner: Number(g.winner),
    lastAction: Number(g.lastAction),
  };
}

export async function gameCount(): Promise<number> {
  return Number(await readContract().gameCount());
}

export function seatOf(game: GameView, address: string | null): number {
  if (!address) return -1;
  return game.players.findIndex((p) => p.toLowerCase() === address.toLowerCase());
}

/** Decrypts the caller's own hand. Slots hold their place: 0 means an empty (already played) slot. */
export async function readHand(id: number, seat: number, signer: Signer, user: string): Promise<number[]> {
  const handles: string[] = await readContract().getHand(id, seat);
  const clear = await userDecrypt(signer, user, handles);
  return handles.map((h) => clear.get(h) ?? 0);
}

export async function myGames(address: string): Promise<number[]> {
  const c = readContract();
  const from = config.deployBlock;
  const [a, b] = await Promise.all([
    c.queryFilter(c.filters.GameCreated(null, address, null), from),
    c.queryFilter(c.filters.GameCreated(null, null, address), from),
  ]);
  const ids = new Set<number>();
  [...a, ...b].forEach((e) => ids.add(Number((e as unknown as { args: { gameId: bigint } }).args.gameId)));
  return [...ids].sort((x, y) => y - x);
}

export async function readLog(id: number): Promise<LogEntry[]> {
  const c = readContract();
  const logs = await c.queryFilter(c.filters.StartCard(id), config.deployBlock).then(async (start) => {
    const rest = await Promise.all([
      c.queryFilter(c.filters.CardPlayed(id), config.deployBlock),
      c.queryFilter(c.filters.IllegalPlay(id), config.deployBlock),
      c.queryFilter(c.filters.CardsDrawn(id), config.deployBlock),
      c.queryFilter(c.filters.MarketExhausted(id), config.deployBlock),
      c.queryFilter(c.filters.ScoresRevealed(id), config.deployBlock),
      c.queryFilter(c.filters.GameOver(id), config.deployBlock),
    ]);
    return [...start, ...rest.flat()];
  });
  type L = { blockNumber: number; index: number; fragment: { name: string }; args: Record<string, bigint> };
  const sorted = (logs as unknown as L[]).sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index);
  return sorted.map((l): LogEntry => {
    const key = `${l.blockNumber}-${l.index}`;
    const a = l.args;
    switch (l.fragment.name) {
      case "StartCard":
        return { key, kind: "start", card: Number(a.card) };
      case "CardPlayed":
        return {
          key,
          kind: "played",
          seat: Number(a.seat),
          card: Number(a.card),
          declaredShape: Number(a.declaredShape),
        };
      case "IllegalPlay":
        return { key, kind: "illegal", seat: Number(a.seat) };
      case "CardsDrawn":
        return { key, kind: "drawn", seat: Number(a.seat), count: Number(a.count) };
      case "MarketExhausted":
        return { key, kind: "market" };
      case "ScoresRevealed":
        return { key, kind: "scores", scores: [Number(a.score0), Number(a.score1)] };
      default:
        return { key, kind: "over", winner: Number(a.winner) };
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Setup: create, three shuffle transactions, deal, reveal the start card.
// ---------------------------------------------------------------------------------------------

export const SETUP_STEPS = 2 + DECK_LAYERS / LAYERS_PER_TX + 1; // create, 3 shuffles, deal, start card

export function setupProgress(game: GameView | null): { done: number; total: number; label: string } {
  if (!game) return { done: 0, total: SETUP_STEPS, label: "Creating the table" };
  let done = 1 + Math.floor(game.layersDone / LAYERS_PER_TX);
  let label = "Shuffling the encrypted deck";
  if (game.status >= Status.AwaitStartCard) {
    done += 1;
    label = "Revealing the start card";
  } else if (game.layersDone >= DECK_LAYERS) {
    label = "Dealing five hidden cards each";
  }
  if (game.status >= Status.Playing) {
    done += 1;
    label = "Ready";
  }
  return { done, total: SETUP_STEPS, label };
}

export async function createGame(signer: Signer, opponent: string): Promise<number> {
  const tx = await writeContract(signer).createGame(opponent);
  const receipt = await tx.wait();
  // Read the id from the event, because a lagging public RPC can return a stale gameCount.
  const iface = readContract().interface;
  for (const log of receipt?.logs ?? []) {
    try {
      const parsed = iface.parseLog(log);
      if (parsed?.name === "GameCreated") return Number(parsed.args.gameId);
    } catch {
      // not our event
    }
  }
  return gameCount();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setupOnce(id: number, signer: Signer): Promise<boolean> {
  const game = await readGame(id);
  if (!game) return false;
  const c = writeContract(signer);
  if (game.status === Status.Shuffling) {
    if (game.layersDone < DECK_LAYERS) {
      await (await c.shuffle(id, LAYERS_PER_TX)).wait();
    } else {
      await (await c.deal(id)).wait();
    }
    return true;
  }
  if (game.status === Status.AwaitStartCard) {
    const pending: string = await c.getPending(id);
    const { value, proof } = await publicReveal(pending);
    await (await c.finalizeStartCard(id, value, proof)).wait();
    return true;
  }
  return false;
}

/**
 * Runs the next setup transaction for the current state. Returns false when nothing is left.
 * Public RPC nodes lag a little behind the chain, so a read right after a transaction can be stale
 * and the next call can revert in gas estimation. Wait a moment and retry a few times.
 */
export async function setupStep(id: number, signer: Signer): Promise<boolean> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const done = await setupOnce(id, signer);
      await sleep(3000);
      return done;
    } catch (e) {
      lastError = e;
      await sleep(4000);
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------------------------------------
// Turns
// ---------------------------------------------------------------------------------------------

export type PlayStage = "encrypting" | "sending" | "waiting" | "confirming";

export class NeedShape extends Error {
  constructor() {
    super("Choose the shape you call for the Whot 20");
    this.name = "NeedShape";
  }
}

async function waitForStatus(id: number, want: Status, notPending?: string) {
  // Public RPC nodes can lag a block behind, so wait until this node has seen the play: the status
  // has moved on and the pending handle is a new one.
  for (let i = 0; i < 20; i++) {
    const g = await readGame(id);
    const pending: string = notPending ? await readContract().getPending(id) : "";
    if (g && g.status === want && (!notPending || pending !== notPending)) return;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("The chain has not shown your play yet, try 'Finish my move' in a moment");
}

/** Second half of a play: public decryption of the result, then finalizePlay. Safe to retry. */
export async function finishPlay(
  id: number,
  signer: Signer,
  declaredShape: number,
  onStage?: (s: PlayStage) => void,
  notPending?: string,
) {
  const c = writeContract(signer);
  onStage?.("waiting");
  await waitForStatus(id, Status.AwaitPlayReveal, notPending);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const pending: string = await c.getPending(id);
      const { value, proof } = await publicReveal(pending);
      if (value !== 0 && numberOf(value) === 20 && (declaredShape < 1 || declaredShape > 5)) throw new NeedShape();
      onStage?.("confirming");
      await (await c.finalizePlay(id, value, proof, declaredShape)).wait();
      return value;
    } catch (e) {
      if (e instanceof NeedShape) throw e;
      lastErr = e;
      onStage?.("waiting");
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  throw lastErr;
}

/** One action for the player: send the encrypted slot, then confirm with the public decryption. */
export async function playSlot(
  id: number,
  signer: Signer,
  user: string,
  slot: number,
  declaredShape: number,
  onStage?: (s: PlayStage) => void,
) {
  onStage?.("encrypting");
  const enc = await encryptSlot(user, slot);
  const before: string = await readContract().getPending(id);
  onStage?.("sending");
  await (await writeContract(signer).play(id, enc.handle, enc.proof)).wait();
  return finishPlay(id, signer, declaredShape, onStage, before);
}

export async function drawFromMarket(id: number, signer: Signer) {
  await (await writeContract(signer).drawCard(id)).wait();
}

export async function finishScores(id: number, signer: Signer) {
  const c = writeContract(signer);
  const [s0, s1]: [string, string] = await c.getScores(id);
  const { values, proof } = await publicRevealMany([s0, s1]);
  await (await c.finalizeScores(id, values[0], values[1], proof)).wait();
}

export async function claimTimeout(id: number, signer: Signer) {
  await (await writeContract(signer).claimTimeout(id)).wait();
}

export function legalSlots(hand: number[], top: Top): boolean[] {
  return hand.map((c) => isLegal(c, top));
}

function bestShape(hand: number[]): number {
  const counts = [0, 0, 0, 0, 0, 0];
  hand.forEach((c) => {
    if (c !== 0 && shapeOf(c) <= 5) counts[shapeOf(c)]++;
  });
  let best = 1;
  for (let s = 2; s <= 5; s++) if (counts[s] > counts[best]) best = s;
  return best;
}

/**
 * Runs the bot seat for one step if it is the bot's turn. The bot is an ordinary wallet: it
 * decrypts its own hand through the ACL and calls the same functions a human would.
 * Returns true if it acted.
 */
async function botStepOnce(id: number, botSigner: Signer, botAddress: string): Promise<boolean> {
  const game = await readGame(id);
  if (!game) return false;
  const seat = seatOf(game, botAddress);
  if (seat < 0 || game.turn !== seat) return false;
  if (game.status === Status.AwaitPlayReveal) {
    const hand = await readHand(id, seat, botSigner, botAddress);
    await finishPlay(id, botSigner, bestShape(hand));
    return true;
  }
  if (game.status === Status.AwaitScores) return false;
  if (game.status !== Status.Playing) return false;
  const hand = await readHand(id, seat, botSigner, botAddress);
  const move = chooseMove(hand, game.top);
  if (move.kind === "draw") {
    await drawFromMarket(id, botSigner);
  } else {
    await playSlot(id, botSigner, botAddress, move.slot, move.declaredShape);
  }
  return true;
}

/** One bot action. Retries after a pause, because a lagging public RPC can make a fresh read stale. */
export async function botStep(id: number, botSigner: Signer, botAddress: string): Promise<boolean> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const done = await botStepOnce(id, botSigner, botAddress);
      await sleep(3000);
      return done;
    } catch (e) {
      lastError = e;
      await sleep(5000);
    }
  }
  throw lastError;
}
