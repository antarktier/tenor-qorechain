// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {IQorePQC, PQC_VERIFY, PQC_KEY_STATUS, ML_DSA_87} from "../interfaces/IQorePQC.sol";
import {Authorization, Order} from "./TenorTypes.sol";

/// @title PqcAuth
/// @notice ML-DSA-87 authorization through QoreChain's pqcKeyStatus and pqcVerify precompiles.
library PqcAuth {
    error PqcPrecompileUnavailable(address precompile);
    error PqcKeyNotProven(address account);
    error UnsupportedPqcAlgorithm(uint8 algorithmId);
    error InvalidPqcSignature(address account);

    string internal constant MESSAGE_PREFIX = "qorechain-msg-v1|qorechain-diana|";
    string internal constant AUTH_TAG = "TENOR_AUTH_V1";
    string internal constant ORDER_TAG = "TENOR_ORDER_V1";

    function authMessage(Authorization memory auth) internal pure returns (bytes memory) {
        return abi.encodePacked(MESSAGE_PREFIX, abi.encode(AUTH_TAG, auth));
    }

    function orderMessage(Order memory order) internal pure returns (bytes memory) {
        return abi.encodePacked(MESSAGE_PREFIX, abi.encode(ORDER_TAG, order));
    }

    function authHash(Authorization memory auth) internal pure returns (bytes32) {
        return keccak256(authMessage(auth));
    }

    function orderHash(Order memory order) internal pure returns (bytes32) {
        return keccak256(orderMessage(order));
    }

    /// @notice Reverts unless `signature` is a valid ML-DSA-87 signature by `account` over `message`.
    function requireValid(address account, bytes calldata signature, bytes memory message) internal view {
        (bool ok, bytes memory result) = PQC_KEY_STATUS.staticcall(abi.encodeCall(IQorePQC.pqcKeyStatus, (account)));
        if (!ok || result.length < 160) revert PqcPrecompileUnavailable(PQC_KEY_STATUS);
        (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven) =
            abi.decode(result, (bool, uint8, bytes, bool));
        if (!registered || !possessionProven) revert PqcKeyNotProven(account);
        if (algorithmId != ML_DSA_87) revert UnsupportedPqcAlgorithm(algorithmId);

        (ok, result) = PQC_VERIFY.staticcall(abi.encodeCall(IQorePQC.pqcVerify, (pubkey, signature, message)));
        if (!ok || result.length != 32) revert PqcPrecompileUnavailable(PQC_VERIFY);
        if (!abi.decode(result, (bool))) revert InvalidPqcSignature(account);
    }
}
