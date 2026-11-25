# Tenor coordination notes

Two workers share this repo. **Never force-push; `git pull --rebase` before every push.**

| Area | Owner |
|---|---|
| `app/` (Vite+ React frontend) and its unit / e2e / axe tests | Frontend worker |
| `contracts/`, `packages/core` (TS SDK: encoding, signing, math), `service/` (indexer + order book API Worker), `scripts/` (Diana + devnet), deploy, root docs | Contracts/backend worker |

Domains (user rule): app `https://tenor.antarktier.com`, API `https://tenor-api.antarktier.com`. No workers.dev / pages.dev URLs.

## Contract: `contracts/src/Tenor.sol` (single deployed contract, module stack)

ABI: `contracts/out/Tenor.sol/Tenor.json` after `forge build` (also exported by `packages/core` as `tenorAbi`).

Units: `strikePrice` is WAD-scaled = strike-asset base units per 1e18 underlying base units. `contractSize` = underlying base units per option. Quantities are whole option counts. Premiums are premium-token base units per option.

### Types (`contracts/src/lib/TenorTypes.sol`)
- `SeriesParams { underlying, strikeAsset, strikePrice, contractSize, expiry(uint64), optionType(0 Call,1 Put), exerciseStyle(0 American,1 European) }`
- `SeriesState { exists, longSupply, shortSupply, poolUnderlying, poolStrike, totalWritten, totalExercised, totalCancelled, finalized }`
- `Op`: 0 Withdraw, 1 Write, 2 Exercise, 3 Cancel, 4 Reclaim, 5 Transfer, 6 CancelOrder, 7 Fill, 8 BumpNonce, 9 ApproveToken
- `Authorization { op, account, verifyingContract, chainId, seriesId, asset, quantity, limit, recipient, flags, nonce, deadline(uint64) }`
- `Order { maker, verifyingContract, chainId, seriesId, isBuy, writeOnFill, quantity, premiumPerOption, premiumToken, nonce, deadline(uint64) }`

### Signed messages (ML-DSA-87, verified on chain by `pqcVerify` 0x…0a01 with the key from `pqcKeyStatus` 0x…0a02)
- Authorization: `bytes("qorechain-msg-v1|qorechain-diana|") ++ abi.encode("TENOR_AUTH_V1", auth)`
- Order: `bytes("qorechain-msg-v1|qorechain-diana|") ++ abi.encode("TENOR_ORDER_V1", order)`
- Order hash = keccak256(order message). Nonces are per account, single-use, any order; `minNonce` bulk-cancels.

### Entry points (all state changes except `deposit`/`createSeries`/`finalize` need an Authorization + signature)
| Function | Auth fields used |
|---|---|
| `deposit(token, amount, account)` | none (pulls ERC-20 from msg.sender, needs ERC-20 approve) |
| `withdraw(auth,sig)` | asset, quantity, recipient |
| `createSeries(SeriesParams) -> seriesId` | permissionless, deduplicated |
| `write(auth,sig)` | seriesId, quantity, recipient (gets longs) |
| `transferPosition(auth,sig)` | seriesId, quantity, recipient |
| `exercise(auth,sig)` | seriesId, quantity, limit (= max amount paid), recipient (gets delivered asset) |
| `cancel(auth,sig)` | seriesId, quantity, recipient — burns matched long+short before expiry |
| `finalize(seriesId)` | permissionless after expiry |
| `reclaim(auth,sig)` | seriesId, quantity, recipient — after expiry, pro-rata pool share |
| `fillOrder(order, makerSig, auth, takerSig)` | Op.Fill: seriesId, asset = premiumToken, quantity = fill size, limit = uint(orderHash), recipient, flags bit0 = taker writes |
| `cancelOrder(order, auth, sig)` | Op.CancelOrder, limit = uint(orderHash) |
| `raiseMinNonce(auth,sig)` | quantity = new minNonce |
| `setTokenApproval` / `transferOwnership` | owner only, Op.ApproveToken |

Views: `seriesCount`, `seriesAt(i)`, `seriesParams(id)`, `seriesState(id)`, `seriesIdOf(params)`, `collateralFor(id,q)`, `longOf(id,acct)`, `shortOf(id,acct)`, `balanceOfToken(acct,token)`, `totalFree`, `totalLocked`, `nonceUsed`, `minNonce`, `filled(orderHash)`, `cancelledOrder(orderHash)`, `hashOrder(order)`, `approvedToken`, `owner`.

Events: `SeriesCreated`, `Deposited`, `Withdrawn`, `Written`, `TransferSingle` (ERC-1155 style, id = seriesId), `Exercised`, `Cancelled`, `SeriesFinalized`, `Reclaimed`, `OrderFilled`, `OrderCancelledEvent`, `AuthorizationConsumed`, `MinNonceRaised`, `TokenApproval`.

## API (`service/`, https://tenor-api.antarktier.com) — in progress, documented in docs/api.md when ready
