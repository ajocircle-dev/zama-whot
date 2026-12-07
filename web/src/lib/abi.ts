export const WHOT_ABI = [
  "function gameCount() view returns (uint256)",
  "function createGame(address opponent) returns (uint256)",
  "function shuffle(uint256 gameId, uint8 layers)",
  "function deal(uint256 gameId)",
  "function finalizeStartCard(uint256 gameId, uint8 card, bytes proof)",
  "function play(uint256 gameId, bytes32 encSlot, bytes inputProof)",
  "function finalizePlay(uint256 gameId, uint8 card, bytes proof, uint8 declaredShape)",
  "function drawCard(uint256 gameId)",
  "function finalizeScores(uint256 gameId, uint16 score0, uint16 score1, bytes proof)",
  "function claimTimeout(uint256 gameId)",
  "function getGame(uint256 gameId) view returns (address[2] players, uint8 status, uint8 turn, uint8 shuffleLayersDone, uint8 deckTop, uint8 topShape, uint8 topNumber, bool topAny, uint8[2] handCount, uint8 winner, uint64 lastAction)",
  "function getHand(uint256 gameId, uint8 seat) view returns (bytes32[])",
  "function getPending(uint256 gameId) view returns (bytes32)",
  "function getScores(uint256 gameId) view returns (bytes32, bytes32)",
  "event GameCreated(uint256 indexed gameId, address indexed player0, address indexed player1)",
  "event StartCard(uint256 indexed gameId, uint8 card)",
  "event CardPlayed(uint256 indexed gameId, uint8 indexed seat, uint8 card, uint8 declaredShape)",
  "event IllegalPlay(uint256 indexed gameId, uint8 indexed seat)",
  "event CardsDrawn(uint256 indexed gameId, uint8 indexed seat, uint8 count)",
  "event MarketExhausted(uint256 indexed gameId)",
  "event ScoresRevealed(uint256 indexed gameId, uint16 score0, uint16 score1)",
  "event GameOver(uint256 indexed gameId, uint8 winner)",
];

export enum Status {
  None = 0,
  Shuffling = 1,
  AwaitStartCard = 2,
  Playing = 3,
  AwaitPlayReveal = 4,
  AwaitScores = 5,
  Finished = 6,
}

export const DECK_LAYERS = 12;
export const LAYERS_PER_TX = 4;
export const DRAW_RESULT = 2;
export const NO_WINNER = 255;
