# Tenor

Tenor is a fully collateralized options market on QoreChain Diana. Traders issue, buy and sell tokenized calls and puts, exercise part or all of a position, and physically settle in the two assets named by the contract. ML-DSA-87 authorizes instructions, and settlement uses the agreed strike without a price oracle.

[Open the Tenor terminal](https://tenor.antarktier.com)

## Diana deployments

| Contract            | Address                                      |
| ------------------- | -------------------------------------------- |
| Tenor v2            | `0x9beC1cbEC21D5BD5702D0F5f236c5C6B1C26522C` |
| Tenor v1            | `0x98B90284751Eb801fa8bb2D5599BaD2fa287fB79` |
| tWETH (18 decimals) | `0x591dA3F4152F6492F1d93dA04e79fF32680c07f0` |
| tUSDC (6 decimals)  | `0xde4d651CD8E1B7CA57Acb38563B70ac02015B97a` |

Choose the Diana deployment in the terminal. Each deployment holds its own balances and positions. The v1 selector lets holders manage positions in the original contract.

## Trade an option

1. Connect QoreX with a proven ML-DSA-87 key and a scoped Diana EVM window.
2. Claim test tokens and deposit them through **Collateral**.
3. Use **Issue** to register a series or lock collateral and write options. The **Options chain** filters by assets, expiry and call or put.
4. Open a series to publish a buy order, sell existing longs, or offer to write options when filled. Fills can use part of the available quantity.
5. Open **Portfolio** to transfer, exercise, close matched positions or reclaim collateral. Use **Records** to inspect settlement transactions.

## Develop and verify

Requirements are Bun, Vite+, Foundry and Playwright Chromium.

```sh
bun install --frozen-lockfile
forge test
vp test run
vp check
cd app && bunx playwright install chromium && cd ..
bun run test:e2e
bun run snapshot
bun run build
```

Browser tests use an isolated Anvil chain and a test-only PQC precompile. The production build is in `app/dist`.

## Documentation

- [Architecture](docs/architecture.md)
- [Contract and client reference](docs/contracts.md)
- [Threat model](docs/threat-model.md)
- [Formal properties](docs/formal-spec.md)
- [Deployment](docs/deployment.md)
- [Design](DESIGN.md)

## QCAI audit

**Stage 1: 72/100 → Stage 2: 82/100, MEDIUM risk.**

- [Stage 1 report](docs/audits/tenor-qcai-stage1.pdf) and [remediation](docs/audits/stage1-remediation.md)
- [Stage 2 report](docs/audits/tenor-qcai-stage2.pdf) and [response](docs/audits/stage2-response.md)

Apache-2.0.
