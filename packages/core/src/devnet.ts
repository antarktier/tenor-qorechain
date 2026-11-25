import { addressFromBytes, deriveCanonicalPqKey, deriveClassicalKey } from "@qorechain/qoresign";
import { bytesToHex, encodeAbiParameters, hexToBytes, keccak256, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

/**
 * LOCAL DEVNET ONLY. Anvil has no QoreChain precompiles, so tests and the local devnet etch
 * MockQorePQC at 0x…0a01/0x…0a02. Clients still produce and locally verify a real ML-DSA-87
 * signature; the mock then accepts `mockSignature(pubkey, message)` in its place.
 * Diana always verifies the real ML-DSA-87 signature through pqcVerify.
 */
export const devMnemonic = "test test test test test test test test test test test junk";

export function devIdentity(index: number) {
  const classical = deriveClassicalKey({
    mnemonic: devMnemonic,
    type: "eth_secp256k1",
    path: `m/44'/60'/0'/0/${index}`,
  });
  const account = privateKeyToAccount(bytesToHex(classical.privateKey));
  const bech32 = addressFromBytes(hexToBytes(account.address)).bech32;
  return {
    account,
    address: account.address,
    bech32,
    classical,
    pq: deriveCanonicalPqKey({ mnemonic: devMnemonic, address: bech32 }),
  };
}

export function mockSignature(pubkey: Hex, message: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], [pubkey, message]));
}
