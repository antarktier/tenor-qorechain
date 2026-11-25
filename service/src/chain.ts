import { PQC_KEY_STATUS, PQC_VERIFY, tenorAbi } from "@tenor/core";
import {
  createPublicClient,
  http,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import type { Config } from "./config";

export const pqAbi = parseAbi([
  "function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)",
  "function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)",
]);

export function client(cfg: Config): PublicClient {
  return createPublicClient({
    transport: http(cfg.rpc, { retryCount: 1, timeout: 15_000 }),
  }) as PublicClient;
}

/** Verifies an ML-DSA-87 signature through the chain's own precompiles (mock precompile on the local devnet). */
export async function verifyOnChain(
  rpc: PublicClient,
  signer: Address,
  signature: Hex,
  message: Hex,
) {
  const [registered, algorithmId, pubkey, proven] = await rpc.readContract({
    address: PQC_KEY_STATUS,
    abi: pqAbi,
    functionName: "pqcKeyStatus",
    args: [signer],
  });
  if (!registered || !proven)
    return { ok: false as const, reason: "Signer has no proven ML-DSA-87 key on chain" };
  if (algorithmId !== 1) return { ok: false as const, reason: "Signer key is not ML-DSA-87" };
  const valid = await rpc.readContract({
    address: PQC_VERIFY,
    abi: pqAbi,
    functionName: "pqcVerify",
    args: [pubkey, signature, message],
  });
  return valid
    ? { ok: true as const }
    : { ok: false as const, reason: "ML-DSA-87 signature is not valid for this order" };
}

export { tenorAbi };
