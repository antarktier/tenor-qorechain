# Threat model

Tenor treats transaction senders, signed documents and the order book as untrusted inputs. The contract verifies account possession, message domain, operation, quantity, recipient, expiration and nonce. A maker and taker both authorize a fill. The v2 EVM sender binding prevents replay of a copied taker transaction by a different account. Independent takers can still race to buy the same public liquidity, and makers can revoke orders or spend available assets before a fill.

Token governance requires the proven owner key. A successor must accept with their own proven key. Asset accounting assumes approved tokens preserve balances and transfer the requested amount. Fee, rebase and callback-dependent tokens are outside the supported asset model. Delisting blocks new deposits and orders using the token. Existing collateral remains available for settlement and withdrawal.

V1 remains an independent contract with its original behavior. Frontend data depends on the public Diana RPC, and price scenario analytics depend on the inputs provided. The terminal signs authorization bytes through QoreX, so traders should verify the deployment and displayed order terms before signing.

The [stage 1 QCAI review](audits/stage1-remediation.md) records contract changes and corresponding tests. The [stage 2 response](audits/stage2-response.md) documents the v2 findings, evidence, and residual risks.
