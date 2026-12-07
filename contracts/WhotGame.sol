// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Confidential Whot (2 players)
/// @notice Nigerian Whot with hidden hands on FHEVM. The market deck is a shuffled array of
/// encrypted card ids, each hand is a list of encrypted card ids only its owner can decrypt,
/// and the top card is public. A play is an encrypted slot index; the contract checks the
/// chosen card against the top card under encryption and only reveals the card if it is legal.
/// @dev Card id encoding: id = shape * 32 + number, shape in 1..6, number in 1..20.
/// shape: 1 circle, 2 triangle, 3 cross, 4 square, 5 star, 6 whot. Id 0 means an empty slot.
/// shape = id >> 5, number = id & 31. Because shape and number are never 0 for a real card,
/// an empty slot can never match a top card.
contract WhotGame is ZamaEthereumConfig {
    // ---------------------------------------------------------------------------------------
    // Constants
    // ---------------------------------------------------------------------------------------

    uint8 public constant DECK_SIZE = 54;
    uint8 public constant HAND_SIZE = 5;
    /// @notice Max encrypted slots a hand can ever hold. Played cards leave an encrypted empty
    /// slot behind, so this caps cards received, not cards held. Hitting it ends the game by count.
    uint8 public constant MAX_SLOTS = 24;
    /// @notice Benes-style network on 64 positions: butterfly layers bit 0..5 then 5..0.
    uint8 public constant SHUFFLE_LAYERS = 12;
    uint64 public constant TURN_TIMEOUT = 1 hours;

    uint8 internal constant SHAPE_WHOT = 6;
    uint8 internal constant NUM_WHOT = 20;
    uint8 internal constant NO_SLOT = 255;
    uint8 internal constant NO_WINNER = 255;
    uint8 internal constant DRAW_RESULT = 2;

    enum Status {
        None,
        Shuffling,
        AwaitStartCard,
        Playing,
        AwaitPlayReveal,
        AwaitScores,
        Finished
    }

    struct Game {
        address[2] players;
        Status status;
        uint8 turn; // seat whose move it is
        uint8 shuffleLayersDone;
        uint8 deckTop; // index of the next market card
        uint8 topShape; // public top card shape (declared shape after a Whot 20)
        uint8 topNumber; // public top card number (20 after a Whot 20)
        bool topAny; // true when the start card was a Whot 20: any card may follow
        uint8[2] handCount; // public, as in table Whot
        uint8 winner; // 0 or 1, DRAW_RESULT for a tie, NO_WINNER while running
        uint64 lastAction;
        euint8 pending; // card under reveal (start card or played card, 0 if the play was illegal)
        euint16[2] scores; // encrypted hand totals, only computed if the market runs out
    }

    uint256 public gameCount;
    mapping(uint256 gameId => Game game) internal _games;
    mapping(uint256 gameId => euint8[54] deck) internal _decks;
    mapping(uint256 gameId => mapping(uint8 seat => euint8[] slots)) internal _hands;

    // ---------------------------------------------------------------------------------------
    // Events and errors
    // ---------------------------------------------------------------------------------------

    event GameCreated(uint256 indexed gameId, address indexed player0, address indexed player1);
    event Shuffled(uint256 indexed gameId, uint8 layersDone);
    event Dealt(uint256 indexed gameId);
    event StartCard(uint256 indexed gameId, uint8 card);
    event PlaySubmitted(uint256 indexed gameId, uint8 indexed seat);
    event CardPlayed(uint256 indexed gameId, uint8 indexed seat, uint8 card, uint8 declaredShape);
    event IllegalPlay(uint256 indexed gameId, uint8 indexed seat);
    event CardsDrawn(uint256 indexed gameId, uint8 indexed seat, uint8 count);
    event MarketExhausted(uint256 indexed gameId);
    event ScoresRevealed(uint256 indexed gameId, uint16 score0, uint16 score1);
    event GameOver(uint256 indexed gameId, uint8 winner);

    error NotPlayer();
    error NotYourTurn();
    error BadStatus(Status expected, Status actual);
    error BadOpponent();
    error ShuffleNotDone();
    error BadShape();
    error TooEarly();

    // ---------------------------------------------------------------------------------------
    // Setup
    // ---------------------------------------------------------------------------------------

    /// @notice Create a game against `opponent` (a friend, or a bot wallet driven by a script).
    /// The deck starts in canonical order as trivially encrypted constants, so its composition is
    /// public and checkable; only the order becomes secret once shuffled.
    function createGame(address opponent) external returns (uint256 gameId) {
        if (opponent == address(0) || opponent == msg.sender) revert BadOpponent();
        gameId = ++gameCount;
        Game storage g = _games[gameId];
        g.players[0] = msg.sender;
        g.players[1] = opponent;
        g.status = Status.Shuffling;
        g.winner = NO_WINNER;
        g.lastAction = uint64(block.timestamp);

        uint8[54] memory cards = canonicalDeck();
        euint8[54] storage deck = _decks[gameId];
        for (uint256 i = 0; i < DECK_SIZE; i++) {
            euint8 c = FHE.asEuint8(cards[i]);
            FHE.allowThis(c);
            deck[i] = c;
        }
        emit GameCreated(gameId, msg.sender, opponent);
    }

    /// @notice Run up to `layers` shuffle layers. Either player may call; split across
    /// transactions to stay under the per-transaction gas and HCU limits.
    /// @dev Each layer pairs position i with i ^ (1 << bit) and swaps the pair when an encrypted
    /// random bit (FHE.randEbool) is true. Nobody, including the players, learns the bits.
    function shuffle(uint256 gameId, uint8 layers) external {
        Game storage g = _games[gameId];
        _onlyPlayer(g);
        _expect(g, Status.Shuffling);
        euint8[54] storage deck = _decks[gameId];
        uint8 done = g.shuffleLayersDone;
        for (uint8 step = 0; step < layers && done < SHUFFLE_LAYERS; step++) {
            uint256 bit = done < 6 ? done : 11 - done;
            uint256 mask = uint256(1) << bit;
            for (uint256 i = 0; i < DECK_SIZE; i++) {
                uint256 j = i ^ mask;
                if (j <= i || j >= DECK_SIZE) continue;
                ebool swap = FHE.randEbool();
                euint8 a = deck[i];
                euint8 b = deck[j];
                euint8 na = FHE.select(swap, b, a);
                euint8 nb = FHE.select(swap, a, b);
                FHE.allowThis(na);
                FHE.allowThis(nb);
                deck[i] = na;
                deck[j] = nb;
            }
            done++;
        }
        g.shuffleLayersDone = done;
        g.lastAction = uint64(block.timestamp);
        emit Shuffled(gameId, done);
    }

    /// @notice Deal HAND_SIZE cards to each player and flip the start card for public reveal.
    function deal(uint256 gameId) external {
        Game storage g = _games[gameId];
        _onlyPlayer(g);
        _expect(g, Status.Shuffling);
        if (g.shuffleLayersDone < SHUFFLE_LAYERS) revert ShuffleNotDone();
        for (uint8 k = 0; k < HAND_SIZE; k++) {
            _giveTop(gameId, g, 0);
            _giveTop(gameId, g, 1);
        }
        euint8 start = _decks[gameId][g.deckTop++];
        g.pending = start;
        FHE.makePubliclyDecryptable(start);
        g.status = Status.AwaitStartCard;
        g.lastAction = uint64(block.timestamp);
        emit Dealt(gameId);
    }

    /// @notice Anyone can submit the public decryption of the start card with its KMS proof.
    function finalizeStartCard(uint256 gameId, uint8 card, bytes calldata proof) external {
        Game storage g = _games[gameId];
        _expect(g, Status.AwaitStartCard);
        _checkSingle(g.pending, card, proof);
        _setTop(g, card, 0);
        if ((card & 31) == NUM_WHOT) g.topAny = true;
        g.status = Status.Playing;
        g.turn = 0;
        g.lastAction = uint64(block.timestamp);
        emit StartCard(gameId, card);
    }

    // ---------------------------------------------------------------------------------------
    // Turns
    // ---------------------------------------------------------------------------------------

    /// @notice Play the card in the encrypted hand slot `encSlot`.
    /// @dev The slot index stays encrypted, so observers cannot link the played card to the turn
    /// it was drawn. Legality is computed under FHE. If legal, the card is removed from the hand
    /// and queued for public reveal; if not, the reveal is 0 and the player draws one card
    /// (the same outcome as going to market), so an illegal attempt reveals nothing about any card.
    function play(uint256 gameId, externalEuint8 encSlot, bytes calldata inputProof) external {
        Game storage g = _games[gameId];
        _expect(g, Status.Playing);
        uint8 seat = _onlyTurn(g);
        euint8 slot = FHE.fromExternal(encSlot, inputProof);
        euint8[] storage hand = _hands[gameId][seat];
        uint256 n = hand.length;

        // Oblivious read of hand[slot]. An out of range slot reads 0 (empty, never legal).
        euint8 card = FHE.asEuint8(0);
        for (uint256 i = 0; i < n; i++) {
            card = FHE.select(FHE.eq(slot, uint8(i)), hand[i], card);
        }

        ebool legal;
        if (g.topAny) {
            legal = FHE.ne(card, 0);
        } else {
            euint8 shape = FHE.shr(card, 5);
            euint8 number = FHE.and(card, 31);
            legal = FHE.or(FHE.or(FHE.eq(shape, g.topShape), FHE.eq(number, g.topNumber)), FHE.eq(number, NUM_WHOT));
        }

        // Clear the slot only if legal.
        euint8 clearIdx = FHE.select(legal, slot, FHE.asEuint8(NO_SLOT));
        euint8 empty = FHE.asEuint8(0);
        address owner = g.players[seat];
        for (uint256 i = 0; i < n; i++) {
            euint8 v = FHE.select(FHE.eq(clearIdx, uint8(i)), empty, hand[i]);
            FHE.allowThis(v);
            FHE.allow(v, owner);
            hand[i] = v;
        }

        euint8 reveal = FHE.select(legal, card, empty);
        FHE.allowThis(reveal);
        FHE.makePubliclyDecryptable(reveal);
        g.pending = reveal;
        g.status = Status.AwaitPlayReveal;
        g.lastAction = uint64(block.timestamp);
        emit PlaySubmitted(gameId, seat);
    }

    /// @notice The current player submits the public decryption of their play and, for a
    /// Whot 20, the shape they call (1..5). `declaredShape` is ignored for other cards.
    function finalizePlay(uint256 gameId, uint8 card, bytes calldata proof, uint8 declaredShape) external {
        Game storage g = _games[gameId];
        _expect(g, Status.AwaitPlayReveal);
        uint8 seat = _onlyTurn(g);
        _checkSingle(g.pending, card, proof);
        g.status = Status.Playing;
        g.lastAction = uint64(block.timestamp);

        if (card == 0) {
            emit IllegalPlay(gameId, seat);
            if (_draw(gameId, g, seat, 1)) g.turn = 1 - seat;
            return;
        }

        uint8 number = card & 31;
        if (number == NUM_WHOT) {
            if (declaredShape == 0 || declaredShape >= SHAPE_WHOT) revert BadShape();
            _setTop(g, card, declaredShape);
        } else {
            _setTop(g, card, 0);
        }
        g.topAny = false;
        g.handCount[seat] -= 1;
        emit CardPlayed(gameId, seat, card, number == NUM_WHOT ? declaredShape : 0);

        if (g.handCount[seat] == 0) {
            _finish(gameId, g, seat);
            return;
        }

        uint8 other = 1 - seat;
        if (number == 2) {
            // Pick Two: opponent draws two and misses the turn.
            _draw(gameId, g, other, 2);
        } else if (number == 14) {
            // General Market: every other player draws one; the player goes again.
            _draw(gameId, g, other, 1);
        } else if (number != 1 && number != 8) {
            // Hold On (1) and Suspension (8) skip this branch: with two players both mean
            // "play again". Every other card passes the turn.
            g.turn = other;
        }
    }

    /// @notice Go to market: draw one card and end the turn.
    function drawCard(uint256 gameId) external {
        Game storage g = _games[gameId];
        _expect(g, Status.Playing);
        uint8 seat = _onlyTurn(g);
        g.lastAction = uint64(block.timestamp);
        if (_draw(gameId, g, seat, 1)) g.turn = 1 - seat;
    }

    /// @notice Anyone can submit the public decryption of both encrypted hand totals once the
    /// market is exhausted. Lower total wins; equal totals are a draw.
    function finalizeScores(uint256 gameId, uint16 score0, uint16 score1, bytes calldata proof) external {
        Game storage g = _games[gameId];
        _expect(g, Status.AwaitScores);
        bytes32[] memory handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(g.scores[0]);
        handles[1] = FHE.toBytes32(g.scores[1]);
        FHE.checkSignatures(handles, abi.encode(score0, score1), proof);
        emit ScoresRevealed(gameId, score0, score1);
        uint8 w = score0 < score1 ? 0 : (score1 < score0 ? 1 : DRAW_RESULT);
        _finish(gameId, g, w);
    }

    /// @notice If the player on turn stalls for TURN_TIMEOUT, the other player can claim the win.
    function claimTimeout(uint256 gameId) external {
        Game storage g = _games[gameId];
        if (g.status != Status.Playing && g.status != Status.AwaitPlayReveal) {
            revert BadStatus(Status.Playing, g.status);
        }
        uint8 other = 1 - g.turn;
        if (msg.sender != g.players[other]) revert NotPlayer();
        if (block.timestamp <= g.lastAction + TURN_TIMEOUT) revert TooEarly();
        _finish(gameId, g, other);
    }

    // ---------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------

    function getGame(
        uint256 gameId
    )
        external
        view
        returns (
            address[2] memory players,
            Status status,
            uint8 turn,
            uint8 shuffleLayersDone,
            uint8 deckTop,
            uint8 topShape,
            uint8 topNumber,
            bool topAny,
            uint8[2] memory handCount,
            uint8 winner,
            uint64 lastAction
        )
    {
        Game storage g = _games[gameId];
        return (
            g.players,
            g.status,
            g.turn,
            g.shuffleLayersDone,
            g.deckTop,
            g.topShape,
            g.topNumber,
            g.topAny,
            g.handCount,
            g.winner,
            g.lastAction
        );
    }

    /// @notice Encrypted hand handles. Only the seat owner is on the ACL, so only they can
    /// user-decrypt them. Empty slots decrypt to 0.
    function getHand(uint256 gameId, uint8 seat) external view returns (euint8[] memory) {
        return _hands[gameId][seat];
    }

    function getPending(uint256 gameId) external view returns (euint8) {
        return _games[gameId].pending;
    }

    function getScores(uint256 gameId) external view returns (euint16, euint16) {
        Game storage g = _games[gameId];
        return (g.scores[0], g.scores[1]);
    }

    /// @notice The standard 54-card Whot deck in canonical order.
    function canonicalDeck() public pure returns (uint8[54] memory d) {
        uint256 k = 0;
        uint8[12] memory full = [1, 2, 3, 4, 5, 7, 8, 10, 11, 12, 13, 14];
        uint8[9] memory short_ = [1, 2, 3, 5, 7, 10, 11, 13, 14];
        uint8[7] memory stars = [1, 2, 3, 4, 5, 7, 8];
        for (uint256 i = 0; i < 12; i++) d[k++] = 1 * 32 + full[i]; // circles
        for (uint256 i = 0; i < 12; i++) d[k++] = 2 * 32 + full[i]; // triangles
        for (uint256 i = 0; i < 9; i++) d[k++] = 3 * 32 + short_[i]; // crosses
        for (uint256 i = 0; i < 9; i++) d[k++] = 4 * 32 + short_[i]; // squares
        for (uint256 i = 0; i < 7; i++) d[k++] = 5 * 32 + stars[i]; // stars
        for (uint256 i = 0; i < 5; i++) d[k++] = 6 * 32 + 20; // whot 20
    }

    // ---------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------

    function _onlyPlayer(Game storage g) internal view {
        if (msg.sender != g.players[0] && msg.sender != g.players[1]) revert NotPlayer();
    }

    function _onlyTurn(Game storage g) internal view returns (uint8 seat) {
        seat = g.turn;
        if (msg.sender != g.players[seat]) revert NotYourTurn();
    }

    function _expect(Game storage g, Status s) internal view {
        if (g.status != s) revert BadStatus(s, g.status);
    }

    function _checkSingle(euint8 handle, uint8 clear, bytes calldata proof) internal {
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(handle);
        FHE.checkSignatures(handles, abi.encode(clear), proof);
    }

    function _setTop(Game storage g, uint8 card, uint8 declaredShape) internal {
        g.topShape = declaredShape != 0 ? declaredShape : card >> 5;
        g.topNumber = card & 31;
    }

    function _giveTop(uint256 gameId, Game storage g, uint8 seat) internal {
        euint8 c = _decks[gameId][g.deckTop++];
        FHE.allow(c, g.players[seat]);
        _hands[gameId][seat].push(c);
        g.handCount[seat] += 1;
    }

    /// @return ok false if the game moved to scoring because the market or the slots ran out.
    function _draw(uint256 gameId, Game storage g, uint8 seat, uint8 count) internal returns (bool ok) {
        uint8 drawn = 0;
        for (uint8 k = 0; k < count; k++) {
            if (g.deckTop >= DECK_SIZE || _hands[gameId][seat].length >= MAX_SLOTS) {
                if (drawn > 0) emit CardsDrawn(gameId, seat, drawn);
                _startScoring(gameId, g);
                return false;
            }
            _giveTop(gameId, g, seat);
            drawn++;
        }
        emit CardsDrawn(gameId, seat, drawn);
        return true;
    }

    /// @dev Sum of card numbers left in each hand, computed under FHE and then made public.
    /// Individual cards stay hidden; only the totals are revealed.
    function _startScoring(uint256 gameId, Game storage g) internal {
        emit MarketExhausted(gameId);
        for (uint8 s = 0; s < 2; s++) {
            euint8[] storage hand = _hands[gameId][s];
            euint16 total = FHE.asEuint16(0);
            for (uint256 i = 0; i < hand.length; i++) {
                total = FHE.add(total, FHE.asEuint16(FHE.and(hand[i], 31)));
            }
            FHE.allowThis(total);
            FHE.makePubliclyDecryptable(total);
            g.scores[s] = total;
        }
        g.status = Status.AwaitScores;
    }

    function _finish(uint256 gameId, Game storage g, uint8 winner) internal {
        g.winner = winner;
        g.status = Status.Finished;
        emit GameOver(gameId, winner);
    }
}
