import { addressFromBytes, type MessageSignature } from "@qorechain/qoresign";
import {
  createWalletClient,
  custom,
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  http,
  keccak256,
  toHex,
  type Address,
  type EIP1193Provider,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { chainOf, keyStatus } from "./client";
import { isLoopback } from "./config";
import { NATIVE_CHAIN_ID, signedMessage } from "./encode";
import type { Deployment } from "./types";

export interface QorexNative {
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<{ bech32Address: string; name?: string }>;
  signArbitrary?(chainId: string, signer: string, data: Uint8Array): Promise<MessageSignature>;
}

declare global {
  interface Window {
    qorex?: { native?: QorexNative; evm?: EIP1193Provider };
    ethereum?: EIP1193Provider;
  }
}

export interface Session {
  kind: "qorex" | "local";
  address: Address;
  bech32: string;
  /** ML-DSA-87 signature bytes over `qorechain-msg-v1|qorechain-diana|` ++ data. */
  signPq(data: Hex): Promise<Hex>;
  wallet(): Promise<WalletClient>;
}

/** Anvil's public test mnemonic. Loopback devnets only. */
export const DEV_MNEMONIC = "test test test test test test test test test test test junk";
export const DEV_ACCOUNTS = 4;

export function base64ToHex(value: string): Hex {
  const bin = atob(value);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return toHex(bytes);
}

/** Signature rule of the devnet mock precompile (contracts/test/mocks/MockQorePQC.sol). Not ML-DSA. */
export function mockPqSignature(pubkey: Hex, data: Hex): Hex {
  return keccak256(
    encodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], [pubkey, signedMessage(data)]),
  );
}

export function devAddress(index: number): Address {
  return mnemonicToAccount(DEV_MNEMONIC, { addressIndex: index }).address;
}

export function localSession(d: Deployment, client: PublicClient, index: number): Session {
  if (!isLoopback(d.rpc))
    throw new Error("Development accounts only work against a loopback devnet.");
  const account = mnemonicToAccount(DEV_MNEMONIC, { addressIndex: index });
  return {
    kind: "local",
    address: account.address,
    bech32: addressFromBytes(hexToBytes(account.address)).bech32,
    async signPq(data) {
      const status = await keyStatus(client, account.address);
      if (!status.registered || !status.possessionProven)
        throw new Error("This development account has no registered post-quantum key.");
      return mockPqSignature(status.pubkey, data);
    },
    wallet: async () => createWalletClient({ account, chain: chainOf(d), transport: http(d.rpc) }),
  };
}

function discoverEvm(): Promise<EIP1193Provider | undefined> {
  return new Promise((resolve) => {
    function finish(provider?: EIP1193Provider) {
      clearTimeout(timer);
      window.removeEventListener("eip6963:announceProvider", announce);
      resolve(provider);
    }
    function announce(event: Event) {
      const detail = (
        event as CustomEvent<{ info?: { rdns?: string }; provider?: EIP1193Provider }>
      ).detail;
      if (detail?.info?.rdns === "network.qore.qorex" && detail.provider) finish(detail.provider);
    }
    const timer = setTimeout(() => finish(window.qorex?.evm ?? window.ethereum), 350);
    window.addEventListener("eip6963:announceProvider", announce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
  });
}

export async function qorexSession(d: Deployment): Promise<Session> {
  const native = window.qorex?.native;
  if (!native) throw new Error("Install or unlock the QoreX wallet to trade on Diana.");
  await native.enable(NATIVE_CHAIN_ID);
  const { bech32Address: bech32 } = await native.getKey(NATIVE_CHAIN_ID);
  const { parseAddress } = await import("@qorechain/qoresign");
  const address = getAddress(parseAddress(bech32).hex);
  return {
    kind: "qorex",
    address,
    bech32,
    async signPq(data) {
      if (!native.signArbitrary)
        throw new Error("This QoreX version cannot sign messages. Update QoreX and try again.");
      const current = await native.getKey(NATIVE_CHAIN_ID);
      if (current.bech32Address !== bech32)
        throw new Error("The QoreX account changed. Connect again.");
      const signature = await native.signArbitrary(NATIVE_CHAIN_ID, bech32, hexToBytes(data));
      if (signature.signatureType !== "ml-dsa-87-hybrid" || !signature.pq)
        throw new Error("QoreX did not return an ML-DSA-87 signature.");
      return base64ToHex(signature.pq.signature);
    },
    async wallet() {
      const provider = await discoverEvm();
      if (!provider) throw new Error("No QoreX EVM provider found.");
      const client = createWalletClient({ chain: chainOf(d), transport: custom(provider) });
      const [active] = await client.requestAddresses();
      if (active?.toLowerCase() !== address.toLowerCase())
        throw new Error("Select the same account in QoreX for native and EVM.");
      if ((await client.getChainId()) !== d.chainId) await client.switchChain({ id: d.chainId });
      return createWalletClient({
        account: address,
        chain: chainOf(d),
        transport: custom(provider),
      });
    },
  };
}
