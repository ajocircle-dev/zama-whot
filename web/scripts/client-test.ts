// Exercises the frontend game client (src/lib) against a local hardhat FHEVM node:
//   terminal 1: npm run chain            (in the repo root)
//   terminal 2: npx hardhat deploy --network localhost
//   terminal 3: NEXT_PUBLIC_NETWORK=local NEXT_PUBLIC_WHOT_ADDRESS=<address> npm run test:client
// It plays a full round, bot vs bot, through the same functions the UI calls.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HDNodeWallet, Mnemonic, Wallet } from "ethers";

const here = dirname(fileURLToPath(import.meta.url));
process.env.NEXT_PUBLIC_NETWORK = "local";

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok: ${msg}`);
}

async function main() {
  if (!process.env.NEXT_PUBLIC_WHOT_ADDRESS) throw new Error("set NEXT_PUBLIC_WHOT_ADDRESS");

  // The web copy of the bot strategy must match the repo's bot strategy.
  const a = readFileSync(join(here, "..", "src", "lib", "strategy.ts"), "utf8")
    .split("\n")
    .slice(1)
    .join("\n");
  const b = readFileSync(join(here, "..", "..", "bot", "strategy.ts"), "utf8");
  assert(a === b, "web strategy copy matches bot/strategy.ts");

  const game = await import("../src/lib/game");
  const { Status } = await import("../src/lib/abi");
  const provider = game.getReadProvider();
  const mnemonic = Mnemonic.fromPhrase("test test test test test test test test test test test junk");
  const wallet = (i: number) => HDNodeWallet.fromMnemonic(mnemonic, `m/44'/60'/0'/0/${i}`).connect(provider);
  const p0 = wallet(1);
  const p1 = wallet(2);
  const outsider = new Wallet(Wallet.createRandom().privateKey, provider);

  const id = await game.createGame(p0, p1.address);
  let g = await game.readGame(id);
  assert(g?.status === Status.Shuffling, "game created and shuffling");
  assert(game.setupProgress(g).done === 1, "setup progress starts at 1 of 6");

  while (await game.setupStep(id, p0)) {
    g = await game.readGame(id);
    console.log(
      `   setup ${game.setupProgress(g).done}/${game.setupProgress(g).total}: ${game.setupProgress(g).label}`,
    );
  }
  g = await game.readGame(id);
  assert(g?.status === Status.Playing, "setup finishes in Playing with a public start card");
  assert(g!.handCount[0] === 5 && g!.handCount[1] === 5, "both hands have 5 cards");

  const hand0 = await game.readHand(id, 0, p0, p0.address);
  const hand1 = await game.readHand(id, 1, p1, p1.address);
  assert(hand0.length === 5 && hand0.every((c) => c > 0), "player 0 decrypts their own hand");
  assert(hand1.length === 5 && hand1.every((c) => c > 0), "player 1 decrypts their own hand");

  let denied = false;
  try {
    const stolen = await game.readHand(id, 0, p1, p1.address);
    denied = stolen.every((c) => c === 0) === false ? false : true;
  } catch {
    denied = true;
  }
  assert(denied, "player 1 cannot read player 0's hand");
  let denied2 = false;
  try {
    await game.readHand(id, 0, outsider, outsider.address);
  } catch {
    denied2 = true;
  }
  assert(denied2, "an outsider cannot read a hand");

  let moves = 0;
  while (moves < 300) {
    g = await game.readGame(id);
    if (g!.status >= Status.AwaitScores) break;
    const who = g!.turn === 0 ? p0 : p1;
    const acted = await game.botStep(id, who, who.address);
    assert(acted || g!.status === Status.AwaitPlayReveal, `move ${moves + 1} acted`);
    moves++;
  }
  g = await game.readGame(id);
  if (g!.status === Status.AwaitScores) await game.finishScores(id, p0);
  g = await game.readGame(id);
  assert(g!.status === Status.Finished, `round finished after ${moves} moves, winner seat ${g!.winner}`);
  const log = await game.readLog(id);
  assert(log.length > 5 && log[0].kind === "start" && log[log.length - 1].kind === "over", "event log is readable");
  console.log("client test passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
