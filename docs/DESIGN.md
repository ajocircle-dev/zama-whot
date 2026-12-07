# Design

## Card encoding

`id = shape * 32 + number`, stored as `euint8`.

| shape    | value | numbers in the deck          |
| -------- | ----- | ---------------------------- |
| circle   | 1     | 1 2 3 4 5 7 8 10 11 12 13 14 |
| triangle | 2     | 1 2 3 4 5 7 8 10 11 12 13 14 |
| cross    | 3     | 1 2 3 5 7 10 11 13 14        |
| square   | 4     | 1 2 3 5 7 10 11 13 14        |
| star     | 5     | 1 2 3 4 5 7 8                |
| whot     | 6     | 20 (five cards)              |

54 cards in total. Under FHE, `shape = id >> 5` and `number = id & 31`. Id 0 marks an empty hand slot. Shapes and
numbers start at 1, so an empty slot can never match the top card.

## What is hidden and what is public

| Hidden (encrypted)                                     | Public                                                   |
| ------------------------------------------------------ | -------------------------------------------------------- |
| every card in each hand (only the owner is on the ACL) | deck composition (canonical constants)                   |
| the market order after the shuffle                     | the top card and the called shape after a Whot 20        |
| which hand slot a player picks                         | whose turn it is, game status                            |
| the card behind an illegal play                        | each player's card count, as at a real Whot table        |
| hand totals until the market runs out                  | cards once legally played, the totals at a market finish |

## What leaks, and why

- **Card counts.** Public by design. They are derivable from public events anyway (a legal play reveals a card, an
  illegal play or a market draw adds one), and they are public in table Whot.
- **Legal or illegal.** A play reveals either the card (legal) or 0 (illegal). An illegal attempt tells observers only
  that the chosen card did not match; it does not say which card or slot. The client knows legality before sending, so
  in practice this only happens by mistake.
- **Slot linkage is hidden.** The slot index is an encrypted input and the read and the removal are oblivious (`FHE.eq`
  plus `FHE.select` over every slot), so observers cannot tell which draw the played card came from.
- **Draw timing.** Everyone sees when a player draws, as in the physical game, but not what.
- **Market finish.** Only the two totals (sum of card numbers) are revealed, not the cards.

## Play validation

```
card  = select over all slots (slot == i ? hand[i] : card)
legal = topAny ? card != 0
               : (shape(card) == topShape) or (number(card) == topNumber) or (number(card) == 20)
hand[i] = select(i == select(legal, slot, 255), 0, hand[i])   for every slot
reveal  = select(legal, card, 0)   -> FHE.makePubliclyDecryptable
```

The reveal is decrypted off chain (relayer public decryption) and submitted back with the KMS proof, checked by
`FHE.checkSignatures`. A forged card value fails that check (tested).

After a Whot 20 the top becomes `(calledShape, 20)`, so the next card must be the called shape or another Whot 20. A
Whot 20 start card sets `topAny`, so any card may follow.

## Shuffle

A 12 layer swap network on 64 positions (54 used): butterfly layers on bit 0 to 5, then 5 to 0, which is the Benes
layout. Each pair swaps when `FHE.randEbool()` is true. A Benes network can produce every ordering of the deck, and
every card can reach every position, but random control bits do not make every ordering exactly equally likely. That is
a known, documented approximation, not a perfectly uniform shuffle. What holds exactly: no one, including both players
and the deployer, knows any control bit, and the deck composition is fixed and public. A test decrypts a shuffled deck
(through a test only harness) and checks the composition is unchanged and the order changed.

## Measured costs (mock environment, from the tests)

| step                            | gas           | HCU                         |
| ------------------------------- | ------------- | --------------------------- |
| deploy                          | 2,667,905     |                             |
| createGame                      | 3,085,917     |                             |
| shuffle, 4 layers (x3 per game) | 8.0M to 9.3M  | 11.4M to 13.3M              |
| play, 5 slot hand               | 837,274       |                             |
| play, 24 slot hand (the cap)    | 2,792,647     | 5,666,096 (depth 1,675,000) |
| finalizePlay                    | about 108,000 |                             |

Limits: 20M HCU per transaction, 5M HCU depth, and 16,777,216 gas per transaction on Sepolia. Six layers in one
transaction would exceed the HCU limit, so the shuffle is split.

## Bot seat

The bot is a second wallet driven by `bot/strategy.ts`, used by the `whot:bot` Hardhat task and planned to run in the
browser with a burner key. It decrypts its own hand through the normal ACL and plays through the same functions. A
contract side bot was not chosen: it would have to search an encrypted hand for a legal card obliviously every turn
(several FHE ops per slot), which costs far more HCU and gas than a human turn, and its hand would be readable by
nobody, which makes it hard to verify. The script bot is simpler, honest, and gives the judge a solo game.

## Known limits

- Hand slots are capped at 24 cards received (played cards leave encrypted empty slots). Hitting the cap ends the game
  by totals, like an empty market.
- No Pick Two stacking or defence, no "last card" call.
- Starting card specials have no effect.
- A player who stalls loses after `TURN_TIMEOUT` (1 hour) via `claimTimeout`.
- Scoring is the plain sum of card numbers (no star doubling).
