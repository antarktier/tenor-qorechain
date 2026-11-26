# QCAI stage 1 remediation

The [stage 1 report](tenor-qcai-stage1.pdf) scored Tenor v1 at 72/100. This table covers the v2 contract release.

| Finding | Severity | Change or evidence | Foundry coverage | Status |
| --- | --- | --- | --- | --- |
| Owner access | High | Token governance requires the current owner's signed authorization. Ownership uses separate operations for proposal and acceptance, each verified against its own proven ML-DSA-87 key. Both transitions emit events. | `test_tokenGovernanceRequiresOwnerPqc`, `test_ownershipRequiresBothProvenKeys` | Remediated |
| Pro-rata overflow | Medium | The existing `mulDiv` implementation computes a 512-bit intermediate. During release the signed quantity is bounded by the writer's short balance and hence by total short supply. The quotient is at most the pool balance. | `testFuzz_reclaimUsesWideProduct`, `testFuzz_mulDivFullPrecision` | Existing safeguard verified |
| ERC-20 return data | Medium | The call requires code at the token address and successful execution. Empty return data and canonical true are accepted. False and malformed data revert. Deposits enforce the exact increase in the contract balance. | `test_transferOptionalReturnAndFalseRollback`, `test_feeOnTransferTokenRejected` | Remediated |
| Series enumeration | Low | `seriesAt(index)` reads one slot in constant time. `seriesPage(offset,limit)` caps reads at 100 IDs per call. | `test_seriesPagesAreBounded` | Bounded |
| Signed-fill front-running | Info | The submitting EVM account must match the PQC-authorized taker. Public orders can still be filled by another eligible taker using their own authorization. | `test_cannotCopyTakerFill`, `test_primaryIssuanceSellOrderPartialFills` | Copied fills blocked |

The Solidity source bundle includes Tenor and TenorDemoToken. Stage 2 submission requires a separate QCAI run.
