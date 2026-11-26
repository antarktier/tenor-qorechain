# Contract and client reference

The canonical ABI is exported from `@tenor/core`. Amounts use ERC-20 base units, quantities count whole options, and strike is strike-asset base units per 10¹⁸ underlying base units.

| Operation                           | Contract entry points                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| Discover series                     | `seriesCount`, `seriesPage`, `seriesAt`, `seriesParams`, `seriesState`           |
| Register series and size a position | `createSeries`, `seriesIdOf`, `collateralFor`                                    |
| Manage funds                        | `deposit`, `withdraw`, `balanceOfToken`, `totalFree`, `totalLocked`              |
| Issue and transfer                  | `write`, `transferPosition`, `longOf`, `shortOf`                                 |
| Exercise, close and settle expiry   | `exercise`, `cancel`, `finalize`, `reclaim`                                      |
| Publish and trade                   | `postOrder`, `hashOrder`, `fillOrder`, `filled`, `cancelOrder`, `cancelledOrder` |
| Revoke old signatures               | `raiseMinNonce`, `minNonce`, `nonceUsed`                                         |
| Govern supported tokens             | `setTokenApproval`, `transferOwnership`, `acceptOwnership`                       |

Series pages contain up to 100 IDs. An American option can be exercised before expiry. European exercise opens in the last hour. Exercise quantities and maximum payment are signed. Before expiry, cancellation burns matched longs and shorts held by the same writer. After expiry, reclaim burns a writer's claim and credits its pro-rata share.

The payload is `qorechain-msg-v1|qorechain-diana|` followed by ABI-encoded `TENOR_AUTH_V1` and the authorization tuple or `TENOR_ORDER_V1` and the order tuple. Authorization includes the operation, account, contract, chain, series, asset, quantity, limit, recipient, flags, nonce and deadline. Maker orders include side, issuance mode, quantity, premium asset and rate, nonce and deadline. Fill authorization binds the maker order hash through its limit field.

Lifecycle events include `SeriesCreated`, `Deposited`, `Withdrawn`, `Written`, `TransferSingle`, `Exercised`, `Cancelled`, `SeriesFinalized`, `Reclaimed`, `OrderPosted`, `OrderFilled` and `OrderCancelledEvent`. `AuthorizationConsumed`, `MinNonceRaised`, `TokenApproval`, `OwnershipProposed` and `OwnershipTransferred` expose signature state and governance transitions.
