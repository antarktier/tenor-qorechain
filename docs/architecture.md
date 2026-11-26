# Architecture

Tenor is a single deployed Solidity contract composed of modules. The series factory registers deterministic IDs from the asset pair, strike, size, expiry, type and exercise style. The collateral engine tracks free and locked token units. The position engine records fungible longs and writer shares, including ERC-1155-style transfer events. The exercise engine handles exercise, expiry and reclamation. The trading engine combines premium settlement, issuance and secondary exchange.

A call locks underlying and a put locks strike asset. Exercise moves the holder's payment into the series pool and credits the received token to a bound recipient. Writers share the remaining pool, including exercise proceeds, when they close a matched long and short or reclaim after expiry. The contract finalizes expired series independently of writer claims.

The static terminal loads deployment metadata and a confirmed event snapshot. Browser RPC calls read live series, balances, order fills, nonce floors and newer event logs. The browser re-reads the unconfirmed tail on refresh. V2 makers publish orders with a proven ML-DSA-87 key and an EVM transaction. The signed payload in the event lets takers verify and execute against the contract. V1 supports direct exchange of signed order JSON.

The frontend obtains QoreX signatures over the same canonical ABI payload as the TypeScript SDK. Diana's proven-key-status and verification precompiles bind the payload to the account. The dashboard uses user-entered scenario inputs for exposure and theoretical valuation. Physical settlement uses only the signed instructions and contract parameters.
