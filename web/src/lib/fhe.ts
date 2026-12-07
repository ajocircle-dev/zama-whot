import type { Signer } from "ethers";
import { config } from "./config";

/** The subset of the relayer SDK instance this app uses. Both the real SDK instance (Sepolia)
 * and the mock instance from @fhevm/mock-utils (local hardhat node) satisfy it. */
export type EncryptedInput = {
  add8(value: number): EncryptedInput;
  encrypt(): Promise<{ handles: (Uint8Array | string)[]; inputProof: Uint8Array | string }>;
};
export type FheInstance = {
  createEncryptedInput(contract: string, user: string): EncryptedInput;
  generateKeypair(): { publicKey: string; privateKey: string };
  createEIP712(
    publicKey: string,
    contracts: string[],
    startTimestamp: number,
    durationDays: number,
  ): {
    domain: Record<string, unknown>;
    types: Record<string, { name: string; type: string }[]>;
    message: Record<string, unknown>;
  };
  userDecrypt(
    pairs: { handle: string; contractAddress: string }[],
    privateKey: string,
    publicKey: string,
    signature: string,
    contracts: string[],
    userAddress: string,
    startTimestamp: number,
    durationDays: number,
  ): Promise<Record<string, bigint | boolean | string>>;
  publicDecrypt(handles: string[]): Promise<{
    clearValues: Record<string, bigint | boolean | string>;
    abiEncodedClearValues: string;
    decryptionProof: string;
  }>;
};

// Local mode: a hardhat FHEVM node has no browser-facing relayer, so scripts/dev-relayer.ts wraps
// the mock FHEVM instance in a small HTTP service. Local development only, never used on Sepolia.
async function createLocalInstance(): Promise<FheInstance> {
  const base = config.devRelayer;
  const call = async (method: string, args: unknown[]) => {
    const r = await fetch(`${base}/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, args }),
    });
    const j = await r.json();
    if (j.error) throw new Error(j.error);
    return j.result;
  };
  await call("ping", []);
  const instance: FheInstance = {
    createEncryptedInput(contract, user) {
      const values: number[] = [];
      const builder: EncryptedInput = {
        add8(v) {
          values.push(v);
          return builder;
        },
        async encrypt() {
          const r = await call("encrypt", [contract, user, values]);
          return { handles: r.handles, inputProof: r.inputProof };
        },
      };
      return builder;
    },
    generateKeypair: () => {
      throw new Error("use generateKeypairAsync in local mode");
    },
    createEIP712: () => {
      throw new Error("use async path in local mode");
    },
    userDecrypt: (pairs, priv, pub, sig, contracts, user, start, days) =>
      call("userDecrypt", [pairs, priv, pub, sig, contracts, user, start, days]),
    publicDecrypt: (handles) => call("publicDecrypt", [handles]),
  };
  (instance as LocalInstance).local = {
    keypair: () => call("generateKeypair", []),
    eip712: (pub, contracts, start, days) => call("createEIP712", [pub, contracts, start, days]),
  };
  return instance;
}

type LocalInstance = FheInstance & {
  local?: {
    keypair(): Promise<{ publicKey: string; privateKey: string }>;
    eip712(
      pub: string,
      contracts: string[],
      start: number,
      days: number,
    ): Promise<ReturnType<FheInstance["createEIP712"]>>;
  };
};

async function createSepoliaInstance(): Promise<FheInstance> {
  // The SDK browser bundle and its wasm files are copied to /relayer by scripts/copy-sdk.mjs.
  const url = new URL("relayer/relayer-sdk-js.js", document.baseURI).href;
  const sdk = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url);
  // The wasm files sit next to the bundle. Without explicit URLs the SDK looks at the site root.
  await sdk.initSDK({
    tfheParams: new URL("relayer/tfhe_bg.wasm", document.baseURI).href,
    kmsParams: new URL("relayer/kms_lib_bg.wasm", document.baseURI).href,
  });
  const instance = await sdk.createInstance({ ...sdk.SepoliaConfig, network: config.rpcUrl });
  return instance as FheInstance;
}

let cached: Promise<FheInstance> | null = null;
export function getFheInstance(): Promise<FheInstance> {
  if (!cached) {
    cached = (config.network === "local" ? createLocalInstance() : createSepoliaInstance()).catch((e) => {
      cached = null;
      throw e;
    });
  }
  return cached;
}

/** A decryption permit: one keypair and one EIP-712 signature per wallet, reused for hand reads. */
type Permit = { publicKey: string; privateKey: string; signature: string; start: number; days: number };
const permits = new Map<string, Permit>();

async function getPermit(fhe: FheInstance, signer: Signer, user: string): Promise<Permit> {
  const key = `${config.contract}:${user}`.toLowerCase();
  const old = permits.get(key);
  if (old) return old;
  const local = (fhe as LocalInstance).local;
  const { publicKey, privateKey } = local ? await local.keypair() : fhe.generateKeypair();
  const start = Math.floor(Date.now() / 1000) - 60;
  const days = 1;
  const eip712 = local
    ? await local.eip712(publicKey, [config.contract], start, days)
    : fhe.createEIP712(publicKey, [config.contract], start, days);
  const types = { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification };
  const signature = await signer.signTypedData(eip712.domain, types, eip712.message);
  const permit = { publicKey, privateKey, signature: signature.replace(/^0x/, ""), start, days };
  permits.set(key, permit);
  return permit;
}

export function forgetPermit(user: string) {
  permits.delete(`${config.contract}:${user}`.toLowerCase());
}

/** Decrypt handles for `user` (their own hand). Returns clear values keyed by handle. */
export async function userDecrypt(signer: Signer, user: string, handles: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const live = handles.filter((h) => !/^0x0+$/.test(h));
  if (live.length === 0) return out;
  const fhe = await getFheInstance();
  const permit = await getPermit(fhe, signer, user);
  const res = await fhe.userDecrypt(
    live.map((handle) => ({ handle, contractAddress: config.contract })),
    permit.privateKey,
    permit.publicKey,
    permit.signature,
    [config.contract],
    user,
    permit.start,
    permit.days,
  );
  for (const h of live) {
    const v = res[h] ?? res[h.toLowerCase()];
    out.set(h, Number(v));
  }
  return out;
}

export async function encryptSlot(user: string, slot: number) {
  const fhe = await getFheInstance();
  const enc = await fhe.createEncryptedInput(config.contract, user).add8(slot).encrypt();
  return { handle: enc.handles[0], proof: enc.inputProof };
}

/** Public decryption of one handle: the clear value plus the KMS proof for the contract. */
export async function publicReveal(handle: string) {
  const fhe = await getFheInstance();
  const res = await fhe.publicDecrypt([handle]);
  const v = res.clearValues[handle] ?? res.clearValues[handle.toLowerCase()];
  return { value: Number(v), proof: res.decryptionProof };
}

export async function publicRevealMany(handles: string[]) {
  const fhe = await getFheInstance();
  const res = await fhe.publicDecrypt(handles);
  const values = handles.map((h) => Number(res.clearValues[h] ?? res.clearValues[h.toLowerCase()]));
  return { values, proof: res.decryptionProof };
}
