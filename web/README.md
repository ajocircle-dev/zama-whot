# Confidential Whot web app

Static Next.js export (no server). Hands are decrypted in the browser with Zama's relayer SDK (`@zama-fhe/relayer-sdk`
0.4.1, browser bundle served from `/relayer`), ethers v6 for the chain, any injected wallet (MetaMask, Rabby, Coinbase
Wallet) for signing.

## Screens

- Landing: what is hidden, what is public, how a round works, quick rules.
- Lobby: connect, play the bot, play a friend by address, join or watch by game number, your games.
- Table: setup progress bar (create, 3 shuffles, deal, start card), top card and called shape, card counts, whose turn,
  your hand (unlock with one gas-free signature), one Play action that sends the encrypted move then confirms the public
  decryption, go to market, Whot 20 shape picker, public log.
- Result: winner, reason, revealed totals if the market ran out.

Solo mode keeps a burner wallet in this browser's localStorage. The player sends it a small amount of testnet ETH once,
and it plays seat 2 through the same contract calls as a human.

## Config (build time)

Copy `.env.example`. The site talks to one network, chosen by `NEXT_PUBLIC_NETWORK`:

- `sepolia` (default): needs `NEXT_PUBLIC_WHOT_ADDRESS`. Uses the real relayer at Zama's testnet.
- `local`: a hardhat FHEVM node plus `npm run dev-relayer`, which wraps the mock FHEVM in a small HTTP service so a
  browser can encrypt and decrypt against the local chain. Dev wallets are the public hardhat accounts (`?acct=1`).
  Never use it with a real network.

```bash
npm install
NEXT_PUBLIC_NETWORK=sepolia NEXT_PUBLIC_WHOT_ADDRESS=0x... NEXT_PUBLIC_DEPLOY_BLOCK=... npm run build   # out/
```

## Tests

```bash
# repo root
npm run chain                                   # local FHEVM node
npx hardhat deploy --network localhost
# web/
npm run dev-relayer
NEXT_PUBLIC_WHOT_ADDRESS=<addr> npm run test:client     # game client against the local node, full round
NEXT_PUBLIC_NETWORK=local NEXT_PUBLIC_WHOT_ADDRESS=<addr> npm run build
CHROME=/usr/bin/google-chrome npm run test:e2e          # headless browser, solo game to the result screen
```

`npm run lint` and `npm run typecheck` cover the app.

## Deploy

```bash
npm run build && npx wrangler pages deploy out --project-name zama-whot --branch main
```
