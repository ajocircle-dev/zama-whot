# Confidential Whot

Whot, the Nigerian card game, on the Zama Protocol (FHEVM). Hands stay encrypted on chain, the market deck is shuffled
with encrypted on-chain randomness, and every play is checked against the top card without revealing the hand. Built for
the Zama Developer Program Mainnet Season 5 (Confidential Gaming). Testnet only (Sepolia).

Live demo (Sepolia testnet): https://zama-whot.pages.dev

Status: contract, tests, live Sepolia deployment and a static web app. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for
the address and measured Sepolia numbers, and [web/README.md](web/README.md) for the frontend.

## Why it needs FHE

On a transparent chain, Whot is not a game: every hand and the order of the market would be readable from storage, so
each player would know exactly what the other holds and what the next draw is. Here:

- each hand is a list of encrypted card ids that only its owner can decrypt (ACL plus user decryption),
- the market order comes from `FHE.randEbool()` swaps that nobody, players included, can see,
- a play is an encrypted slot index, and legality (same shape, same number, or Whot 20) is computed under FHE, so an
  illegal attempt reveals nothing about any card.

## How a round works

1. `createGame(opponent)` loads the standard 54 card deck as encrypted constants (public composition).
2. `shuffle(gameId, 4)` three times runs a 12 layer encrypted swap network (4 layers per transaction to stay under the
   HCU and Sepolia gas limits).
3. `deal(gameId)` gives 5 hidden cards to each player and flips the start card for public decryption.
4. `finalizeStartCard` submits the decrypted start card with the KMS proof (anyone can call).
5. On your turn: `play(gameId, encSlot, proof)`, then `finalizePlay(gameId, card, proof, calledShape)` with the public
   decryption of the result. A legal card becomes the new top card. An illegal one decrypts to 0 and you draw a card.
   `drawCard` goes to market.
6. Empty your hand to win. If the market runs out, encrypted hand totals are revealed and the lower total wins.

Specials (2 player rules): Pick Two (2) makes the opponent draw two, General Market (14) makes the opponent draw one,
Hold On (1) and Suspension (8) give you another turn, Whot 20 is wild and you call the next shape.

See [docs/DESIGN.md](docs/DESIGN.md) for the card encoding, what is hidden, what leaks, and the shuffle and cost
numbers.

## Playing solo

The second seat can be a bot. The bot is an ordinary wallet that decrypts its own hand like any player and submits the
same encrypted moves (`bot/strategy.ts`, `npx hardhat whot:bot`). It gets no special access. The planned frontend runs
the same logic in the browser with a burner wallet.

## Develop

```bash
npm install
npm run compile
npm test            # FHEVM mock environment
```

Sepolia (keys are read from gitignored `.secrets/deployer.key` and `.secrets/bot.key`):

```bash
npx hardhat deploy --network sepolia
npx hardhat --network sepolia whot:new          # create, shuffle, deal vs the bot key
npx hardhat --network sepolia whot:bot --game 1 # run the bot seat
npx hardhat --network sepolia whot:hand --game 1 --seat 0
```

Set `SEPOLIA_RPC_URL` to use your own RPC (defaults to a public endpoint).

## Layout

- `contracts/WhotGame.sol`: the game
- `contracts/test/WhotGameHarness.sol`: test only, loads a fixed deck order for deterministic tests
- `test/`: unit tests and a full bot vs bot match with the real FHE shuffle
- `bot/strategy.ts`: naive bot strategy
- `tasks/WhotGame.ts`: Hardhat tasks for Sepolia play
- `web/`: static Next.js frontend (relayer SDK, SVG cards)
- `docs/`: design, deployment numbers, frontend notes, screenshots

Started from Zama's [fhevm-hardhat-template](https://github.com/zama-ai/fhevm-hardhat-template). License:
BSD-3-Clause-Clear (template), see LICENSE.
