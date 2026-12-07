> Status: built. This was the plan; the implementation is in `web/` (see web/README.md). Differences: it uses the
> relayer SDK directly with ethers instead of wagmi, and a local mode backed by a dev relayer.

# Frontend plan (phase 2)

Stack: Next.js (static export) with `@zama-fhe/relayer-sdk` (web build), ethers v6, a wallet connector (injected wallets
on Sepolia). Hosted on Cloudflare Pages (free tier, static output).

## Screens

1. Landing: what Confidential Whot is, why the hands must be encrypted, a "Play the bot" button.
2. Lobby: create a game against a friend's address or the bot, or open a game by id.
3. Table: top card, called shape, both card counts, market size, turn indicator, your hand (decrypted locally), a "Go to
   market" button, and a log of public events.
4. Result: winner, and the revealed totals if the market ran out.

## Relayer SDK flows

- Init: `initSDK()` then `createInstance(SepoliaConfig)` with the wallet provider.
- Hand: read `getHand(gameId, seat)` handles, then one user decryption request for all of them (keypair, EIP-712
  signature once per session, `userDecrypt`). Re-decrypt after each change.
- Play: `createEncryptedInput(contract, user).add8(slot).encrypt()`, send `play`, then `publicDecrypt([pending])` and
  send `finalizePlay` with the clear value and proof. The UI shows one "Play" action and does both transactions in
  sequence.
- Start card and scores: `publicDecrypt` then `finalizeStartCard` or `finalizeScores`.
- Setup: `createGame`, three `shuffle(id, 4)` calls and `deal`, shown as one progress bar.

## Solo mode (bot)

The browser creates a burner wallet for the bot seat (kept in localStorage), the player funds it with a small amount of
Sepolia ETH in one transaction, and the page runs `bot/strategy.ts` logic with the burner key whenever it is the bot's
turn. Same contract path as a human seat.

## Open questions for phase 2

- Game setup costs about 30M gas in four transactions (create plus three shuffles) before the deal, so the UX needs a
  clear progress state, and the bot burner needs enough Sepolia ETH.
- Relayer public decryption latency on Sepolia sets the turn speed; measure it on the live deploy.
- Use a public RPC or a free tier key for reads; never ship a private key in the bundle.
