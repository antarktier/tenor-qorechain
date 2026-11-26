# Protocol properties

Let L and S be the series' outstanding long supply and writer shares. Let U and K be the underlying and strike balances in its pool. Let N be the underlying notional for one option, and P its WAD strike.

**C1 · Collateral sufficiency.** Before finalization, S ≥ L. Calls require U ≥ L×N. Puts require K ≥ ceil(L×N×P/10¹⁸). Writing adds backing and equal long and writer quantities. Exercise subtracts long rights and releases their delivery amount. Put collateral rounds up on entry and down on delivery. Closing q matched rights withdraws floor(pool×q/S). The retained proportion is at least (S−q)/S, which is at least (L−q)/L for q ≤ L ≤ S.

**C2 · Asset conservation.** For each approved token, free account balances sum to total free and all pool balances sum to total locked. Their sum equals total deposited minus total withdrawn, assuming exact-transfer tokens and excluding tokens sent directly to the contract. Writes and settlement are internal ledger movements.

**A1 · Authorization.** Successful protected instructions require a proven key, a valid signature over the operation data and domain, and an unconsumed nonce at or above the account floor. A successful authorization consumes its nonce. A reverted instruction restores the prior nonce and balance state. A fill also requires the signed taker to be the submitting EVM account.

**L1 · Lifecycle.** Active longs may be transferred and may be exercised within their window. Each exercised or closed option consumes one long. Finalization at or after expiry removes remaining exercise rights. Writer claims may then be reclaimed exactly once per claimed unit. The final writer receives the remaining pool balance.

Foundry exercises these properties through lifecycle regressions, financial arithmetic fuzz tests and stateful sequences over deposits, writes, transfers, exercises, cancellations, reclamations and withdrawals.
