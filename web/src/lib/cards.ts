export const SHAPES = ["", "circle", "triangle", "cross", "square", "star", "whot"] as const;
export type ShapeName = (typeof SHAPES)[number];

export const shapeOf = (card: number) => card >> 5;
export const numberOf = (card: number) => card & 31;
export const isWhot = (card: number) => card !== 0 && numberOf(card) === 20;

export const SPECIAL_NAMES: Record<number, string> = {
  1: "Hold On",
  2: "Pick Two",
  8: "Suspension",
  14: "General Market",
  20: "Whot",
};

export function describeCard(card: number): string {
  if (card === 0) return "empty";
  if (isWhot(card)) return "Whot 20";
  return `${SHAPES[shapeOf(card)]} ${numberOf(card)}`;
}
