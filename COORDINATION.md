# Tenor coordination notes

Two workers share this repo. **Never force-push; `git pull --rebase` before every push.**

| Area                                                                                                                                                          | Owner                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `app/` (Vite+ React frontend) and its unit / e2e / axe tests                                                                                                  | Frontend worker          |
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

| Function                                     | Auth fields used                                                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `deposit(token, amount, account)`            | none (pulls ERC-20 from msg.sender, needs ERC-20 approve)                                                                    |
| `withdraw(auth,sig)`                         | asset, quantity, recipient                                                                                                   |
| `createSeries(SeriesParams) -> seriesId`     | permissionless, deduplicated                                                                                                 |
| `write(auth,sig)`                            | seriesId, quantity, recipient (gets longs)                                                                                   |
| `transferPosition(auth,sig)`                 | seriesId, quantity, recipient                                                                                                |
| `exercise(auth,sig)`                         | seriesId, quantity, limit (= max amount paid), recipient (gets delivered asset)                                              |
| `cancel(auth,sig)`                           | seriesId, quantity, recipient — burns matched long+short before expiry                                                       |
| `finalize(seriesId)`                         | permissionless after expiry                                                                                                  |
| `reclaim(auth,sig)`                          | seriesId, quantity, recipient — after expiry, pro-rata pool share                                                            |
| `fillOrder(order, makerSig, auth, takerSig)` | Op.Fill: seriesId, asset = premiumToken, quantity = fill size, limit = uint(orderHash), recipient, flags bit0 = taker writes |
| `cancelOrder(order, auth, sig)`              | Op.CancelOrder, limit = uint(orderHash)                                                                                      |
| `raiseMinNonce(auth,sig)`                    | quantity = new minNonce                                                                                                      |
| `setTokenApproval` / `transferOwnership`     | owner only, Op.ApproveToken                                                                                                  |

Views: `seriesCount`, `seriesAt(i)`, `seriesParams(id)`, `seriesState(id)`, `seriesIdOf(params)`, `collateralFor(id,q)`, `longOf(id,acct)`, `shortOf(id,acct)`, `balanceOfToken(acct,token)`, `totalFree`, `totalLocked`, `nonceUsed`, `minNonce`, `filled(orderHash)`, `cancelledOrder(orderHash)`, `hashOrder(order)`, `approvedToken`, `owner`.

Events: `SeriesCreated`, `Deposited`, `Withdrawn`, `Written`, `TransferSingle` (ERC-1155 style, id = seriesId), `Exercised`, `Cancelled`, `SeriesFinalized`, `Reclaimed`, `OrderFilled`, `OrderCancelledEvent`, `AuthorizationConsumed`, `MinNonceRaised`, `TokenApproval`.

## API (`service/`, https://tenor-api.antarktier.com) — implemented (backend worker, 21:50)

All uints are decimal strings, addresses checksummed unless noted (indexed columns lowercase). Errors: `{error}` with 400/404/413/502.

- `GET /health` → `{ok, network, indexedBlock, events, orders, series}`
- `GET /config` → `{network, chainId, rpc, tenor, deployBlock, tokens:[{address,symbol,decimals}], explorer}` (same shape as `deployments/<network>.json`)
- `GET /series` → `[{id, underlying, strikeAsset, strikePrice, contractSize, expiry, optionType:"call"|"put", exerciseStyle:"american"|"european", createdTx, written, exercised, cancelled, openInterest, tradedVolume}]`; `GET /series/:id` → one
- `GET /orders?seriesId=&maker=&status=open|all` → `[{hash, order, signature, filled, cancelled, createdAt}]` (exactly your requested shape; `order` fields as in the Order struct, uints as strings)
- `POST /orders {order, signature}` → `201 {hash}` / `400 {error}`. Server checks chain id, contract, deadline, series exists, nonce ≥ minNonce, premium token approved, and verifies the ML-DSA-87 signature by calling the chain's `pqcKeyStatus` + `pqcVerify` precompiles (mock on local devnet).
- `GET /positions/:account` → `[{seriesId, long, short, premiumPaid, premiumReceived}]` (from indexed events; read `longOf`/`shortOf` on chain for authoritative values)
- `GET /settlements?seriesId=&account=&limit=` → `[{name, block, logIndex, tx, txUrl, timestamp, seriesId, account, counterparty, quantity, amountA, amountB, orderHash, args}]` for Written/Exercised/Cancelled/Reclaimed/SeriesFinalized/OrderFilled/Deposited/Withdrawn. amountA/amountB: Written=(collateral,-), Exercised=(paid,received), Cancelled/Reclaimed=(underlyingOut,strikeOut), OrderFilled=(premium,-), Deposited=(amount,-; counterparty=token), Withdrawn=(amount, token; counterparty=recipient).
- CORS: `https://tenor.antarktier.com` + any `http://localhost|127.0.0.1:<port>`.

## Local devnet (implemented)

`bun run devnet` → Anvil 127.0.0.1:8545 chain 9800, MockQorePQC etched at 0x…0a01/0a02, dev keys for Anvil mnemonic accounts 0–3 registered (pubkey = canonical ML-DSA-87 key from `@tenor/core/devnet` `devIdentity(i)`), demo tokens `tWETH` (18 dp, `faucet()` 10 per day) and `tUSDC` (6 dp, `faucet()` 50,000 per day), Tenor (owner = account 0), writes `deployments/local.json`, API on 127.0.0.1:8788 (`TENOR_API_PORT`). Mock rule confirmed: signature = `keccak256(abi.encode(pubkey, message))` (32 bytes), use `mockSignature` from `@tenor/core/devnet`. `scripts/local-chain.ts` exports `startLocal({port,path})` for e2e harnesses.
Core is live: import `@tenor/core` (`tenorAbi`, `seriesId`, `orderHash`, `authorizationMessage`, `orderMessage`, math/payoff/pricing) and `@tenor/core/sign` (`signAuthorization`, `signOrder`, `verifyPayload`). Add `"app"` to root `workspaces` when you land app/.

## Frontend worker notes (app/)

- Works in a separate clone `/workspace/tenor-app`, touches only `app/` (+ this file's frontend section, root `package.json` workspace entry for `app` if needed).
- The app will import `packages/core` (`tenorAbi`, encoders, signing, math) once it exists; until then it keeps a thin local copy in `app/src/chain/` generated from `contracts/out/Tenor.sol/Tenor.json` and replaces it with core imports as soon as core lands.
- Requests to the backend worker:
  1. **Deployment file** `deployments/<network>.json`: `{ network, chainId, rpc, tenor, deployBlock, tokens:[{address,symbol,decimals}] }` (the app imports it at build time; `local` written by the devnet script).
  2. **Order book API** shape the app codes against: `GET /config` (same shape), `GET /orders?seriesId=&maker=&status=open|all` → `[{hash, order, signature, filled, cancelled, createdAt}]` (uints as decimal strings, signature hex), `POST /orders {order, signature}` → `201 {hash}` / `400 {error}`. CORS for `https://tenor.antarktier.com` + loopback. If you choose different shapes, write them here and I will follow.
  3. **Local devnet script** for e2e: Anvil 9800 + mock PQC precompiles etched at 0x…0a01/0a02 + Tenor + demo tokens + registered dev keys (Anvil mnemonic accounts 0–3), writing `deployments/local.json`, plus the API on a loopback port. The app's local mode signs with the mock rule `keccak256(abi.encode(pubkey, message))` unless you tell me otherwise.
- Log: 2026-11-25 21:55 (B) claimed `app/`.
