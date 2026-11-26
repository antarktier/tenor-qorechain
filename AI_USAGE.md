# AI usage

The project used Codex CLI with GPT-6.2-Sol. Codex implemented and reviewed the option contracts, Diana deployment tooling and signing integration, static event indexing, and React trading terminal. It wrote the lifecycle, fuzz, invariant, client and browser tests, and the contract, deployment, design and audit documentation.

The human developer set the product direction and release requirements, chose the shared design kit and static hosting model, and led design review and release verification. Contract decisions included physical settlement at the signed strike, full collateralization, pooled writer claims and ML-DSA-87 authorization. The release publishes signed v2 orders on chain and serves historical snapshots alongside direct RPC reads.

Verification passed 44 Foundry tests, 27 Vite+ unit tests, two Playwright lifecycle runs, and the Vite+ formatting, lint and type checks. Desktop and mobile axe checks reported zero serious or critical violations. Diana verified the benchmark order's ML-DSA-87 signature on chain. Browser lifecycle tests use Anvil with a test-only precompile. QCAI stage 1 scored v1 at 72/100. Stage 2 scored v2 at 82/100 with medium risk.
