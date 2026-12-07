// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {WhotGame} from "../WhotGame.sol";

/// @notice Test-only harness. Lets tests load a known deck order and skip the shuffle so game
/// scenarios are deterministic. Never deployed to a live network.
contract WhotGameHarness is WhotGame {
    function debugSetDeck(uint256 gameId, uint8[54] calldata cards) external {
        Game storage g = _games[gameId];
        _expect(g, Status.Shuffling);
        for (uint256 i = 0; i < DECK_SIZE; i++) {
            euint8 c = FHE.asEuint8(cards[i]);
            FHE.allowThis(c);
            _decks[gameId][i] = c;
        }
        g.shuffleLayersDone = SHUFFLE_LAYERS;
    }

    /// @dev Lets tests check that the shuffle keeps the deck composition intact.
    function debugAllowDeck(uint256 gameId) external {
        for (uint256 i = 0; i < DECK_SIZE; i++) FHE.allow(_decks[gameId][i], msg.sender);
    }

    function debugDeckHandle(uint256 gameId, uint256 i) external view returns (euint8) {
        return _decks[gameId][i];
    }
}
