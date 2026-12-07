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

async function reveal(hre: HardhatRuntimeEnvironment, handle: string) {
  const r = await hre.fhevm.publicDecrypt([handle]);
  return { value: Number(r.clearValues[handle as `0x${string}`]), proof: r.decryptionProof };
}

task("whot:new", "Create a game (signer 0 vs the bot signer), shuffle, deal and reveal the start card")
  .addOptionalParam("address", "WhotGame address")
  .addOptionalParam("opponent", "Opponent address (defaults to signer 1, the bot)")
  .setAction(async (args, hre) => {
    await hre.fhevm.initializeCLIApi();
    const [me, bot] = await hre.ethers.getSigners();
    const game = await contract(hre, args.address);
    await (await game.connect(me).createGame(args.opponent ?? bot.address)).wait();
    const id = await game.gameCount();
    console.log(`game ${id} created`);
    for (let i = 0; i < 3; i++) {
      await (await game.connect(me).shuffle(id, 4)).wait();
      console.log(`shuffle ${(i + 1) * 4}/12 layers`);
    }
    await (await game.connect(me).deal(id)).wait();
    const s = await reveal(hre, await game.getPending(id));
    await (await game.finalizeStartCard(id, s.value, s.proof)).wait();
    console.log(`start card ${s.value} (shape ${s.value >> 5}, number ${s.value & 31})`);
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
    for (const h of handles) cards.push(Number(await hre.fhevm.userDecryptEuint(FhevmType.euint8, h, addr, who)));
    console.log(cards.map((c, i) => `${i}:${c === 0 ? "-" : `${c >> 5}/${c & 31}`}`).join(" "));
  });

task("whot:bot", "Run the bot seat until the game ends")
  .addOptionalParam("address", "WhotGame address")
  .addParam("game", "Game id", undefined, types.int)
  .addOptionalParam("seat", "Bot seat", 1, types.int)
  .addOptionalParam("poll", "Poll interval in ms", 4000, types.int)
  .setAction(async (args, hre) => {
    await hre.fhevm.initializeCLIApi();
    const signers = await hre.ethers.getSigners();
    const bot = signers[args.seat];
    const game = await contract(hre, args.address);
    const addr = await game.getAddress();
    for (;;) {
      const g = await game.getGame(args.game);
      const status = Number(g.status);
      if (status >= 5) {
        console.log(`game over or scoring (status ${status}), winner ${g.winner}`);
        return;
      }
      if (status !== 3 || Number(g.turn) !== args.seat) {
        await new Promise((r) => setTimeout(r, args.poll));
        continue;
      }
      const handles = await game.getHand(args.game, args.seat);
      const hand: number[] = [];
      for (const h of handles) hand.push(Number(await hre.fhevm.userDecryptEuint(FhevmType.euint8, h, addr, bot)));
      const move = chooseMove(hand, { shape: Number(g.topShape), number: Number(g.topNumber), any: g.topAny });
      if (move.kind === "draw") {
        await (await game.connect(bot).drawCard(args.game)).wait();
        console.log("bot goes to market");
        continue;
      }
      const enc = await hre.fhevm.createEncryptedInput(addr, bot.address).add8(move.slot).encrypt();
      await (await game.connect(bot).play(args.game, enc.handles[0], enc.inputProof)).wait();
      const r = await reveal(hre, await game.getPending(args.game));
      await (await game.connect(bot).finalizePlay(args.game, r.value, r.proof, move.declaredShape)).wait();
      console.log(`bot played ${r.value >> 5}/${r.value & 31}`);
    }
  });
