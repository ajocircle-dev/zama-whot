import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { chooseMove } from "../bot/strategy";
import { Status, publicReveal, decryptHand, deploy, playSlot } from "./helpers";
import { WhotGameHarness } from "../types";

describe("WhotGame full match (real FHE shuffle, bot vs bot)", function () {
  let p0: HardhatEthersSigner, p1: HardhatEthersSigner;
  let game: WhotGameHarness;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    [, p0, p1] = await ethers.getSigners();
    game = await deploy();
  });

  it("plays a complete round from shuffle to a verified result", async function () {
    this.timeout(120_000);
    await (await game.connect(p0).createGame(p1.address)).wait();
    const id = await game.gameCount();
    for (let i = 0; i < 3; i++) await (await game.connect(p0).shuffle(id, 4)).wait();
    await (await game.connect(p1).deal(id)).wait();
    const start = await publicReveal(await game.getPending(id));
    await (await game.finalizeStartCard(id, start.value, start.proof)).wait();

    const seats = [p0, p1];
    let moves = 0;
    while (Number((await game.getGame(id)).status) === Status.Playing && moves < 200) {
      const g = await game.getGame(id);
      const seat = Number(g.turn);
      const who = seats[seat];
      const hand = await decryptHand(game, id, seat, who);
      const move = chooseMove(hand, { shape: Number(g.topShape), number: Number(g.topNumber), any: g.topAny });
      if (move.kind === "draw") {
        await (await game.connect(who).drawCard(id)).wait();
      } else {
        const r = await playSlot(game, id, who, move.slot, move.declaredShape);
        expect(r.revealed).to.eq(hand[move.slot]);
      }
      moves++;
    }
    let g = await game.getGame(id);
    if (Number(g.status) === Status.AwaitScores) {
      const [s0, s1] = await game.getScores(id);
      const r = await fhevm.publicDecrypt([s0, s1]);
      await (
        await game.finalizeScores(
          id,
          Number(r.clearValues[s0 as `0x${string}`]),
          Number(r.clearValues[s1 as `0x${string}`]),
          r.decryptionProof,
        )
      ).wait();
      g = await game.getGame(id);
    }
    console.log(`      match finished after ${moves} moves, winner seat ${g.winner}, cards left ${g.handCount}`);
    expect(Number(g.status)).to.eq(Status.Finished);
  });
});
