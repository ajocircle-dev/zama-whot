// Kept identical to ../../bot/strategy.ts below this line (the web build cannot import outside web/); npm run test:client checks it.
/**
 * Naive Whot bot strategy, shared by the Hardhat task and the tests.
 * The bot is an ordinary player wallet: it user-decrypts its own hand like a human would and
 * submits the same encrypted moves, so the contract gives it no special powers or knowledge.
 */
export type Top = { shape: number; number: number; any: boolean };
export type Move = { kind: "play"; slot: number; declaredShape: number } | { kind: "draw" };

export const shapeOf = (card: number) => card >> 5;
export const numberOf = (card: number) => card & 31;

export function isLegal(card: number, top: Top): boolean {
  if (card === 0) return false;
  if (top.any) return true;
  return shapeOf(card) === top.shape || numberOf(card) === top.number || numberOf(card) === 20;
}

/** Prefer specials that keep the turn, then plain cards, and keep Whot 20 for last. */
export function chooseMove(hand: number[], top: Top): Move {
  const legal = hand.map((card, slot) => ({ card, slot })).filter((x) => isLegal(x.card, top));
  if (legal.length === 0) return { kind: "draw" };
  const rank = (card: number) => {
    const n = numberOf(card);
    if (n === 20) return 3;
    if (n === 2 || n === 14 || n === 1 || n === 8) return 0;
    return 1;
  };
  legal.sort((a, b) => rank(a.card) - rank(b.card));
  const pick = legal[0];
  let declaredShape = 0;
  if (numberOf(pick.card) === 20) {
    const counts = [0, 0, 0, 0, 0, 0];
    hand.forEach((c, i) => {
      if (c !== 0 && i !== pick.slot && shapeOf(c) <= 5) counts[shapeOf(c)]++;
    });
    declaredShape = 1;
    for (let s = 2; s <= 5; s++) if (counts[s] > counts[declaredShape]) declaredShape = s;
  }
  return { kind: "play", slot: pick.slot, declaredShape };
}
