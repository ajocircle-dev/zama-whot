# Deployment

## Sepolia (live)

| Item                | Value                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------- |
| Network             | Sepolia testnet (chain id 11155111)                                                   |
| WhotGame            | `0x071618Ed110380f676fB4408e837525A8eA38c29`                                          |
| Deploy tx           | `0x5505d8a2d55d373f0453d527718764f817e9aff3896e689e39cc44db8615ec6b` (block 12287595) |
| Etherscan           | https://sepolia.etherscan.io/address/0x071618Ed110380f676fB4408e837525A8eA38c29       |
| Source verification | not done (no Etherscan API key was available)                                         |

The first live round was played with `whot:new` and `whot:bot --both`, game 1: created, three shuffle transactions,
deal, public start card reveal, then both seats played to a finished game (seat 1 won by emptying the hand).

## Measured on Sepolia

| Step                        | Gas                 | Wall time       |
| --------------------------- | ------------------- | --------------- |
| deploy                      | 18,711,790          | one block       |
| shuffle, 4 layers (x3)      | 25.2M to 29.4M each | 11 to 13 s each |
| deal                        | 2.93M               | 7 s             |
| finalizeStartCard           | 0.38M               | 6.5 s           |
| play (5 to 6 cards in hand) | 2.2M to 2.5M        | 7 to 13 s       |
| finalizePlay                | 0.40M               | 5 to 6 s        |
| drawCard                    | 0.31M               | 10 s            |

Zama public decryption (relayer) took 2.3 s to 4.8 s per reveal in this run, one 6.9 s outlier earlier. User decryption
of one hand card took about 2.3 s.

Live gas is several times the mock environment numbers in DESIGN.md. Sepolia gas prices were very low (about 0.001 to
0.003 gwei when checked). ETH actually spent for the deploy and the whole of game 1, including some failed attempts
while fixing the tooling: about 0.0016 ETH from the deployer wallet and about 0.0054 ETH from the bot wallet (which
played about half of the moves).

## Browser run on Sepolia (headless Chrome, real relayer SDK)

`E2E_SEPOLIA=1 node web/scripts/e2e.mjs` drives the built site with a wallet bridge that signs with the deployer key in
node. What was seen live (games 6 and 7):

- Solo game created from the lobby, the burner bot wallet funded, then three shuffles, deal and the start card public
  reveal done by the page itself in about 85 s end to end.
- Unlocking the hand (one typed data signature, user decryption through the relayer) worked, and cards were played,
  including a General Market, with the bot answering from its burner wallet.
- A browser round has not yet been finished to the result screen on Sepolia. The runs ended on public RPC lag reverts
  (since hardened with retries and settle pauses) and then the deployer ran out of test ETH, because every run funds a
  new burner bot wallet (0.006 ETH each, and the burner key is lost when the e2e browser profile is thrown away). Game 1
  was finished to a result with the CLI tasks, and the local node run finishes the whole UI flow.

Sepolia quirks found while testing:

- Public RPC nodes can lag a block or two, so a read right after a transaction can show old state. The tasks and the
  frontend wait for the new state before the next step.
- The relayer checks the ACL through its own node, so a public decryption right after the transaction can fail once or
  twice. The tasks and the frontend retry.
- A user decryption permit that starts "now" can be rejected as starting in the relayer's future (`requestValidity`).
  Permits start one minute in the past.

## Redeploy

```bash
npx hardhat deploy --network sepolia      # uses .secrets/deployer.key
```

Then set `NEXT_PUBLIC_WHOT_ADDRESS` and `NEXT_PUBLIC_DEPLOY_BLOCK` and rebuild the site (see web/README.md).
