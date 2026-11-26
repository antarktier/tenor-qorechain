// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

enum OptionType {
    Call,
    Put
}

enum ExerciseStyle {
    American,
    European
}

/// @notice Deterministic contractual parameters of an option series.
struct SeriesParams {
    address underlying;
    address strikeAsset;
    uint256 strikePrice; // strike asset base units per 1e18 underlying base units (WAD)
    uint256 contractSize; // underlying base units per option
    uint64 expiry; // unix seconds
    OptionType optionType;
    ExerciseStyle exerciseStyle;
}

struct SeriesState {
    bool exists;
    uint256 longSupply; // outstanding long options (unexercised, not cancelled)
    uint256 shortSupply; // outstanding writer claims on the collateral pool
    uint256 poolUnderlying; // underlying held by the series pool
    uint256 poolStrike; // strike asset held by the series pool
    uint256 totalWritten;
    uint256 totalExercised;
    uint256 totalCancelled;
    bool finalized;
}

/// @notice Operation codes bound into every post-quantum authorization message.
enum Op {
    Withdraw,
    Write,
    Exercise,
    Cancel,
    Reclaim,
    Transfer,
    CancelOrder,
    Fill,
    BumpNonce,
    ApproveToken,
    ProposeOwner,
    AcceptOwner
}

/// @notice A single post-quantum authorized instruction.
/// @dev Bound fields: operation type, contract address, chain id, asset configuration
///      (series id or token), quantities, recipient, nonce and expiration.
struct Authorization {
    Op op;
    address account;
    address verifyingContract;
    uint256 chainId;
    bytes32 seriesId;
    address asset;
    uint256 quantity;
    uint256 limit; // op-specific bound: max premium / max strike payment / order hash as uint
    address recipient;
    uint256 flags; // op-specific flags (Fill: bit 0 = taker writes the options it sells)
    uint256 nonce;
    uint64 deadline;
}

/// @notice Signed premium order for primary issuance or secondary trading of long options.
struct Order {
    address maker;
    address verifyingContract;
    uint256 chainId;
    bytes32 seriesId;
    bool isBuy; // maker buys longs (pays premium) when true; sells longs when false
    bool writeOnFill; // primary issuance: maker sells by writing new options at fill time
    uint256 quantity;
    uint256 premiumPerOption; // premium token base units per option
    address premiumToken;
    uint256 nonce;
    uint64 deadline;
}
