import { task, types } from "hardhat/config";
import type { HardhatRuntimeEnvironment } from "hardhat/types";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { chooseMove } from "../bot/strategy";

// Signer index 0 is the player (deployer key), index 1 is the bot key.
// Examples:
//   npx hardhat --network sepolia whot:new
//   npx hardhat --network sepolia whot:bot --game 1
//   npx hardhat --network sepolia whot:hand --game 1 --seat 0

async function contract(hre: HardhatRuntimeEnvironment, address?: string) {
  const addr = address ?? (await hre.deployments.get("WhotGame")).address;
  return hre.ethers.getContractAt("WhotGame", addr);
}

// Start the permit a minute in the past: the relayer rejects permits that start slightly in its future.
const decryptOpts = () => ({ validity: { startTimestamp: Math.floor(Date.now() / 1000) - 60, durationDays: 1 } });

const revealMs: number[] = [];
async function reveal(hre: HardhatRuntimeEnvironment, handle: string) {
  const t0 = Date.now();
  // The relayer checks the ACL through its own RPC node, which can lag a block or two behind the
  // transaction that made the handle public. Retry a few times instead of failing the move.
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await hre.fhevm.publicDecrypt([handle]);
      const ms = Date.now() - t0;
      revealMs.push(ms);
      console.log(`  public decryption took ${(ms / 1000).toFixed(1)}s (${attempt + 1} attempt(s))`);
      return { value: Number(r.clearValues[handle as `0x${string}`]), proof: r.decryptionProof };
    } catch (e) {
      if (attempt >= 6) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

async function sent(label: string, p: Promise<{ wait(): Promise<{ gasUsed: bigint; hash: string } | null> }>) {
  const t0 = Date.now();
  const rc = await (await p).wait();
  console.log(`  ${label}: tx ${rc?.hash} gas ${rc?.gasUsed} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return rc;
}

task("whot:new", "Create a game (signer 0 vs the bot signer), shuffle, deal and reveal the start card")
  .addOptionalParam("address", "WhotGame address")
  .addOptionalParam("opponent", "Opponent address (defaults to signer 1, the bot)")
  .addOptionalParam("resume", "Resume setup of an existing game id", undefined, types.int)
  .setAction(async (args, hre) => {
    await hre.fhevm.initializeCLIApi();
    const [me, bot] = await hre.ethers.getSigners();
    const game = await contract(hre, args.address);
    let id: bigint;
    if (args.resume) {
      id = BigInt(args.resume);
    } else {
      const before = await game.gameCount();
      await sent("createGame", game.connect(me).createGame(args.opponent ?? bot.address));
      id = before + 1n;
      console.log(`game ${id} created`);
    }
    // State driven, like the frontend: public RPC nodes can lag a block behind, so re-read until
    // the state moves instead of assuming the previous transaction is visible.
    for (let guard = 0; guard < 40; guard++) {
      const g = await game.getGame(id);
      const status = Number(g.status);
      if (status >= 3) break;
      if (status === 1 && Number(g.shuffleLayersDone) < 12) {
        await sent(`shuffle ${Number(g.shuffleLayersDone) + 4}/12`, game.connect(me).shuffle(id, 4));
      } else if (status === 1) {
        await sent("deal", game.connect(me).deal(id));
      } else if (status === 2) {
        const s = await reveal(hre, await game.getPending(id));
        await sent("finalizeStartCard", game.finalizeStartCard(id, s.value, s.proof));
        console.log(`start card ${s.value} (shape ${s.value >> 5}, number ${s.value & 31})`);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  });

task("whot:hand", "User-decrypt your own hand")
  .addOptionalParam("address", "WhotGame address")
  .addParam("game", "Game id", undefined, types.int)
  .addOptionalParam("seat", "Seat (0 or 1)", 0, types.int)
  .setAction(async (args, hre) => {
    await hre.fhevm.initializeCLIApi();
    const signers = await hre.ethers.getSigners();
    const who = signers[args.seat];
    const game = await contract(hre, args.address);
    const addr = await game.getAddress();
    const handles = await game.getHand(args.game, args.seat);
    const cards: number[] = [];
    for (const h of handles)
      cards.push(Number(await hre.fhevm.userDecryptEuint(FhevmType.euint8, h, addr, who, decryptOpts())));
    console.log(cards.map((c, i) => `${i}:${c === 0 ? "-" : `${c >> 5}/${c & 31}`}`).join(" "));
  });

task("whot:bot", "Run the bot seat until the game ends")
  .addOptionalParam("address", "WhotGame address")
  .addParam("game", "Game id", undefined, types.int)
  .addOptionalParam("seat", "Bot seat", 1, types.int)
  .addOptionalParam("poll", "Poll interval in ms", 4000, types.int)
  .addFlag("both", "Play both seats from this process (signer 0 and 1), one move at a time")
  .setAction(async (args, hre) => {
    await hre.fhevm.initializeCLIApi();
    const signers = await hre.ethers.getSigners();
    const game = await contract(hre, args.address);
    const addr = await game.getAddress();
    // Give a lagging public RPC node time to show the new state before the next read.
    const settle = () => new Promise((r) => setTimeout(r, 4000));
    for (;;) {
      const g = await game.getGame(args.game);
      const status = Number(g.status);
      const seat = args.both ? Number(g.turn) : args.seat;
      const bot = signers[seat];
      if (status >= 5) {
        console.log(`game over or scoring (status ${status}), winner ${g.winner}`);
        if (revealMs.length)
          console.log(
            `reveal latency: avg ${(revealMs.reduce((a, b) => a + b, 0) / revealMs.length / 1000).toFixed(1)}s over ${revealMs.length}`,
          );
        return;
      }
      if (status === 4 && Number(g.turn) === seat) {
        // A play is waiting for its public decryption (for example after an interrupted run).
        const r = await reveal(hre, await game.getPending(args.game));
        await sent("finalizePlay (resume)", game.connect(bot).finalizePlay(args.game, r.value, r.proof, 1));
        await settle();
        continue;
      }
      if (status !== 3 || Number(g.turn) !== seat) {
        await new Promise((r) => setTimeout(r, args.poll));
        continue;
      }
      const handles = await game.getHand(args.game, seat);
      const hand: number[] = [];
      for (const h of handles)
        hand.push(Number(await hre.fhevm.userDecryptEuint(FhevmType.euint8, h, addr, bot, decryptOpts())));
      const move = chooseMove(hand, { shape: Number(g.topShape), number: Number(g.topNumber), any: g.topAny });
      if (move.kind === "draw") {
        await sent("drawCard", game.connect(bot).drawCard(args.game));
        console.log("bot goes to market");
        await settle();
        continue;
      }
      const enc = await hre.fhevm.createEncryptedInput(addr, bot.address).add8(move.slot).encrypt();
      const before = await game.getPending(args.game);
      await sent("play", game.connect(bot).play(args.game, enc.handles[0], enc.inputProof));
      for (
        let i = 0;
        i < 20 &&
        (Number((await game.getGame(args.game)).status) !== 4 || (await game.getPending(args.game)) === before);
        i++
      ) {
        await new Promise((r) => setTimeout(r, 1500));
      }
      const r = await reveal(hre, await game.getPending(args.game));
      await sent("finalizePlay", game.connect(bot).finalizePlay(args.game, r.value, r.proof, move.declaredShape));
      console.log(`seat ${seat} played ${r.value >> 5}/${r.value & 31}`);
      await settle();
    }
  });
