// Copies the Zama relayer SDK browser bundle and its wasm files into public/relayer so the
// static site serves them itself (no CDN dependency). Output is rebuilt on every build.
import { cpSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "node_modules", "@zama-fhe", "relayer-sdk", "bundle");
const dst = join(here, "..", "public", "relayer");
if (!existsSync(src)) throw new Error("relayer-sdk bundle not found, run npm install first");
mkdirSync(dst, { recursive: true });
for (const f of ["relayer-sdk-js.js", "tfhe_bg.wasm", "kms_lib_bg.wasm", "workerHelpers.js"]) {
  cpSync(join(src, f), join(dst, f));
}
console.log("relayer SDK bundle copied to public/relayer");
