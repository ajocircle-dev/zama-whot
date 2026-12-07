// Local development only. Wraps @fhevm/mock-utils' mock FHEVM instance in a tiny HTTP service so the
// browser app can encrypt inputs and decrypt against a local hardhat FHEVM node (npm run chain).
//   npm run dev-relayer      (listens on 127.0.0.1:8546)
import { createServer } from "node:http";
import { Contract, JsonRpcProvider } from "ethers";
import { MockFhevmInstance } from "@fhevm/mock-utils";

const RPC = process.env.RPC_URL || "http://127.0.0.1:8545";
const PORT = Number(process.env.PORT || 8546);
const EIP712_ABI = [
  "function eip712Domain() view returns (bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions)",
];

const hex = (b: Uint8Array | string) => (typeof b === "string" ? b : "0x" + Buffer.from(b).toString("hex"));

type Json = unknown;
const ser = (v: Json): Json =>
  JSON.parse(
    JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x instanceof Uint8Array ? hex(x) : x)),
  );

async function main() {
  const provider = new JsonRpcProvider(RPC, undefined, { staticNetwork: true, cacheTimeout: -1 });
  const meta = await provider.send("fhevm_relayer_metadata", []);
  const kms = await new Contract(meta.KMSVerifierAddress, EIP712_ABI, provider).eip712Domain();
  const inp = await new Contract(meta.InputVerifierAddress, EIP712_ABI, provider).eip712Domain();
  const fhe = await MockFhevmInstance.create(
    provider,
    provider,
    {
      aclContractAddress: meta.ACLAddress,
      chainId: meta.chainId,
      gatewayChainId: meta.gatewayChainId,
      inputVerifierContractAddress: meta.InputVerifierAddress,
      kmsContractAddress: meta.KMSVerifierAddress,
      verifyingContractAddressDecryption: kms.verifyingContract,
      verifyingContractAddressInputVerification: inp.verifyingContract,
    },
    { inputVerifierProperties: {}, kmsVerifierProperties: {} },
  );

  const handlers: Record<string, (a: any[]) => Promise<Json> | Json> = {
    ping: () => "pong",
    generateKeypair: () => fhe.generateKeypair(),
    createEIP712: ([pub, contracts, start, days]) => fhe.createEIP712(pub, contracts, start, days),
    encrypt: async ([contract, user, values]) => {
      const input = fhe.createEncryptedInput(contract, user);
      for (const v of values as number[]) input.add8(v);
      const r = await input.encrypt();
      return { handles: r.handles.map(hex), inputProof: hex(r.inputProof) };
    },
    userDecrypt: ([pairs, priv, pub, sig, contracts, user, start, days]) =>
      fhe.userDecrypt(pairs, priv, pub, sig, contracts, user, start, days),
    publicDecrypt: ([handles]) => fhe.publicDecrypt(handles),
  };

  createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type");
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const { method, args } = JSON.parse(body || "{}");
        const h = handlers[method];
        if (!h) throw new Error(`unknown method ${method}`);
        const result = ser(await h(args ?? []));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ result }));
      } catch (e) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ error: (e as Error).message }));
      }
    });
  }).listen(PORT, "127.0.0.1", () => console.log(`dev relayer on http://127.0.0.1:${PORT} (rpc ${RPC})`));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
