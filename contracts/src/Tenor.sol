// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {TradingEngine} from "./modules/TradingEngine.sol";

/// @title Tenor
/// @notice Fully collateralized, physically settled options with ML-DSA-87 authorization on QoreChain.
/// @dev Module stack: TenorBase -> CollateralEngine -> SeriesFactory -> PositionEngine -> ExerciseEngine -> TradingEngine.
contract Tenor is TradingEngine {
    string public constant VERSION = "tenor-1";

    constructor(address initialOwner, address[] memory initialTokens) {
        if (initialOwner == address(0)) revert ZeroAddress();
        owner = initialOwner;
        for (uint256 i; i < initialTokens.length; ++i) {
            approvedToken[initialTokens[i]] = true;
            emit TokenApproval(initialTokens[i], true);
        }
    }
}
