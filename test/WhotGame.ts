import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { expect } from "chai";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { WhotGameHarness } from "../types";
import {
  CIR,
  TRI,
  CRO,
  SQU,
  STA,
  WHOT,
  W20,
  c,
  Status,
  buildDeck,
  publicReveal,
  decryptHand,
  deploy,
  setupGame,
  playSlot,
} from "./helpers";

describe("WhotGame", function () {
  let p0: HardhatEthersSigner, p1: HardhatEthersSigner, eve: HardhatEthersSigner;
  let game: WhotGameHarness;

  before(async function () {
    [, p0, p1, eve] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    game = await deploy();
  });

  async function state(id: bigint) {
    const g = await game.getGame(id);
    return {
      status: Number(g.status),
      turn: Number(g.turn),
      topShape: Number(g.topShape),
      topNumber: Number(g.topNumber),
      topAny: g.topAny,
      count: [Number(g.handCount[0]), Number(g.handCount[1])],
      winner: Number(g.winner),
      deckTop: Number(g.deckTop),
    };
  }

  describe("deck and setup", function () {
    it("canonical deck is the standard 54 card Whot deck", async function () {
      const d = (await game.canonicalDeck()).map(Number);
      expect(d.length).to.eq(54);
      const byShape = [0, 0, 0, 0, 0, 0, 0];
      d.forEach((x) => byShape[x >> 5]++);
      expect(byShape.slice(1)).to.deep.eq([12, 12, 9, 9, 7, 5]);
      expect(d.filter((x) => x === W20).length).to.eq(5);
      d.forEach((x) => {
        expect(x & 31).to.be.within(1, 20);
      });
    });

    it("reports deploy and createGame gas", async function () {
      const f = await ethers.getContractFactory("WhotGame");
      const g = await f.deploy();
      const rc = await g.deploymentTransaction()!.wait();
      const rc2 = await (await g.connect(p0).createGame(p1.address)).wait();
      console.log(`      deploy gas ${rc!.gasUsed}, createGame gas ${rc2!.gasUsed}`);
      expect(rc2!.gasUsed).to.be.lt(16_777_216n);
    });

    it("rejects a zero or self opponent", async function () {
      await expect(game.connect(p0).createGame(ethers.ZeroAddress)).to.be.revertedWithCustomError(game, "BadOpponent");
      await expect(game.connect(p0).createGame(p0.address)).to.be.revertedWithCustomError(game, "BadOpponent");
    });

    it("only players can shuffle or deal, and dealing needs a finished shuffle", async function () {
      await (await game.connect(p0).createGame(p1.address)).wait();
      await expect(game.connect(eve).shuffle(1, 1)).to.be.revertedWithCustomError(game, "NotPlayer");
      await expect(game.connect(p0).deal(1)).to.be.revertedWithCustomError(game, "ShuffleNotDone");
      await expect(game.connect(eve).deal(1)).to.be.revertedWithCustomError(game, "NotPlayer");
    });

    it("FHE shuffle keeps the deck composition and changes the order", async function () {
      await (await game.connect(p0).createGame(p1.address)).wait();
      const gas: bigint[] = [];
      for (let i = 0; i < 6; i++) {
        const rc = await (await game.connect(i % 2 ? p1 : p0).shuffle(1, 2)).wait();
        gas.push(rc!.gasUsed);
      }
      expect((await state(1n)).status).to.eq(Status.Shuffling);
      console.log(`      shuffle gas per 2-layer tx: ${gas.join(", ")}`);
      // Extra calls after completion do nothing more.
      await (await game.connect(p0).shuffle(1, 3)).wait();
      expect((await game.getGame(1)).shuffleLayersDone).to.eq(12);

      await (await game.connect(eve).debugAllowDeck(1)).wait();
      const addr = await game.getAddress();
      const out: number[] = [];
      for (let i = 0; i < 54; i++) {
        const h = await game.debugDeckHandle(1, i);
        out.push(Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, addr, eve)));
      }
      const canon = (await game.canonicalDeck()).map(Number);
      expect([...out].sort((a, b) => a - b)).to.deep.eq([...canon].sort((a, b) => a - b));
      expect(out).to.not.deep.eq(canon);
    });

    it("a 4-layer shuffle transaction stays inside the HCU and Sepolia gas limits", async function () {
      await (await game.connect(p0).createGame(p1.address)).wait();
      for (let i = 0; i < 3; i++) {
        const rc = await (await game.connect(p0).shuffle(1, 4)).wait();
        const hcu = fhevm.computeTransactionHCU(rc!);
        console.log(`      4-layer shuffle: gas ${rc!.gasUsed}, HCU ${hcu.globalHCU}, depth ${hcu.maxHCUDepth}`);
        expect(rc!.gasUsed).to.be.lt(16_777_216n);
        expect(hcu.globalHCU).to.be.lt(20_000_000);
      }
      expect((await game.getGame(1)).shuffleLayersDone).to.eq(12);
      await (await game.connect(p0).deal(1)).wait();
      expect((await game.getGame(1)).status).to.eq(BigInt(Status.AwaitStartCard));
    });

    it("deals 5 private cards each and reveals the start card publicly", async function () {
      const h0 = [c(CIR, 1), c(CIR, 2), c(TRI, 3), c(SQU, 4), c(STA, 5)];
      const h1 = [c(TRI, 7), c(CRO, 10), c(SQU, 11), c(STA, 7), W20];
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      expect(await decryptHand(game, id, 0, p0)).to.deep.eq(h0);
      expect(await decryptHand(game, id, 1, p1)).to.deep.eq(h1);
      const s = await state(id);
      expect(s.status).to.eq(Status.Playing);
      expect([s.topShape, s.topNumber]).to.deep.eq([CRO, 13]);
      expect(s.count).to.deep.eq([5, 5]);
      expect(s.turn).to.eq(0);
    });

    it("rejects a forged start card reveal", async function () {
      await (await game.connect(p0).createGame(p1.address)).wait();
      await (await game.connect(p0).debugSetDeck(1, buildDeck([1, 2, 3, 4, 5], [1, 2, 3, 4, 5], c(CRO, 13)))).wait();
      await (await game.connect(p0).deal(1)).wait();
      const { proof } = await publicReveal(await game.getPending(1));
      await expect(game.finalizeStartCard(1, c(CRO, 14), proof)).to.be.reverted;
    });

    it("a Whot 20 start card lets any card follow", async function () {
      const h0 = [c(TRI, 3), 0, 0, 0, 0].map((x) => x || c(CIR, 4));
      const id = await setupGame(game, p0, p1, buildDeck(h0, h0, W20));
      expect((await state(id)).topAny).to.eq(true);
      const r = await playSlot(game, id, p0, 0);
      expect(r.revealed).to.eq(c(TRI, 3));
      expect((await state(id)).topAny).to.eq(false);
    });
  });

  describe("access control on hidden hands", function () {
    it("the opponent and outsiders cannot decrypt a hand", async function () {
      const id = await setupGame(game, p0, p1, buildDeck([33, 34, 35, 36, 37], [65, 66, 67, 68, 69], c(CRO, 13)));
      const addr = await game.getAddress();
      const h = (await game.getHand(id, 0))[0];
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, h, addr, p1)).to.be.rejected;
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, h, addr, eve)).to.be.rejected;
      await expect(fhevm.publicDecrypt([h])).to.be.rejected;
    });

    it("only the player on turn can play, draw or finalize", async function () {
      const id = await setupGame(game, p0, p1, buildDeck([33, 34, 35, 36, 37], [65, 66, 67, 68, 69], c(CRO, 13)));
      const addr = await game.getAddress();
      const enc = await fhevm.createEncryptedInput(addr, p1.address).add8(0).encrypt();
      await expect(game.connect(p1).play(id, enc.handles[0], enc.inputProof)).to.be.revertedWithCustomError(
        game,
        "NotYourTurn",
      );
      await expect(game.connect(p1).drawCard(id)).to.be.revertedWithCustomError(game, "NotYourTurn");
      const enc0 = await fhevm.createEncryptedInput(addr, p0.address).add8(0).encrypt();
      await (await game.connect(p0).play(id, enc0.handles[0], enc0.inputProof)).wait();
      const { value, proof } = await publicReveal(await game.getPending(id));
      await expect(game.connect(p1).finalizePlay(id, value, proof, 0)).to.be.revertedWithCustomError(
        game,
        "NotYourTurn",
      );
      await expect(game.connect(p0).drawCard(id)).to.be.revertedWithCustomError(game, "BadStatus");
    });

    it("an encrypted input bound to another user is rejected", async function () {
      const id = await setupGame(game, p0, p1, buildDeck([33, 34, 35, 36, 37], [65, 66, 67, 68, 69], c(CRO, 13)));
      const addr = await game.getAddress();
      const enc = await fhevm.createEncryptedInput(addr, p1.address).add8(0).encrypt();
      await expect(game.connect(p0).play(id, enc.handles[0], enc.inputProof)).to.be.reverted;
    });
  });

  describe("play validation", function () {
    const h0 = [c(CRO, 3), c(TRI, 13), c(CIR, 7), W20, c(SQU, 10)];
    const h1 = [c(CIR, 4), c(CIR, 5), c(SQU, 3), c(TRI, 4), c(STA, 3)];

    it("same shape is legal and removes the card", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      const r = await playSlot(game, id, p0, 0);
      console.log(`      play gas (5 slots): ${r.playGas}, finalize gas: ${r.finalizeGas}`);
      expect(r.revealed).to.eq(c(CRO, 3));
      const s = await state(id);
      expect([s.topShape, s.topNumber]).to.deep.eq([CRO, 3]);
      expect(s.count).to.deep.eq([4, 5]);
      expect(s.turn).to.eq(1);
      expect(await decryptHand(game, id, 0, p0)).to.deep.eq([0, ...h0.slice(1)]);
    });

    it("same number is legal", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      const r = await playSlot(game, id, p0, 1);
      expect(r.revealed).to.eq(c(TRI, 13));
    });

    it("an illegal card reveals nothing, stays in hand, and costs a market draw", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13), [c(STA, 8)]));
      await playSlot(game, id, p0, 2);
      expect((await game.queryFilter(game.filters.IllegalPlay(id))).length).to.eq(1);
      const s = await state(id);
      expect([s.topShape, s.topNumber]).to.deep.eq([CRO, 13]);
      expect(s.count).to.deep.eq([6, 5]);
      expect(s.turn).to.eq(1);
      expect(await decryptHand(game, id, 0, p0)).to.deep.eq([...h0, c(STA, 8)]);
    });

    it("the illegal reveal is 0, not the attempted card", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      const r = await playSlot(game, id, p0, 2);
      expect(r.revealed).to.eq(0);
    });

    it("an out of range or already played slot is illegal", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(SQU, 3)));
      expect((await playSlot(game, id, p0, 9)).revealed).to.eq(0);
      // p1 plays square 3 (slot 2), then p0 plays square 10 (slot 4), then p1 tries the same slot again.
      expect((await playSlot(game, id, p1, 2)).revealed).to.eq(c(SQU, 3));
      expect((await playSlot(game, id, p0, 4)).revealed).to.eq(c(SQU, 10));
      expect((await playSlot(game, id, p1, 2)).revealed).to.eq(0);
    });

    it("rejects a forged play reveal", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      const addr = await game.getAddress();
      const enc = await fhevm.createEncryptedInput(addr, p0.address).add8(2).encrypt();
      await (await game.connect(p0).play(id, enc.handles[0], enc.inputProof)).wait();
      const { proof } = await publicReveal(await game.getPending(id));
      // Real reveal is 0 (illegal). Claiming a legal card must fail.
      await expect(game.connect(p0).finalizePlay(id, c(CRO, 3), proof, 0)).to.be.reverted;
    });
  });

  describe("Whot 20 wild", function () {
    const h0 = [W20, c(CIR, 7), c(CIR, 8), c(CIR, 10), c(CIR, 11)];
    const h1 = [c(TRI, 4), c(STA, 4), W20, c(SQU, 3), c(STA, 3)];

    it("is legal on anything and sets the called shape", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      const r = await playSlot(game, id, p0, 0, STA);
      expect(r.revealed).to.eq(W20);
      const s = await state(id);
      expect([s.topShape, s.topNumber]).to.deep.eq([STA, 20]);
      expect(s.turn).to.eq(1);
      // Triangle 4 does not match the called star.
      expect((await playSlot(game, id, p1, 0)).revealed).to.eq(0);
    });

    it("the called shape must be followed", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      await playSlot(game, id, p0, 0, STA);
      expect((await playSlot(game, id, p1, 1)).revealed).to.eq(c(STA, 4));
    });

    it("can be answered with another Whot 20", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      await playSlot(game, id, p0, 0, SQU);
      expect((await playSlot(game, id, p1, 2, CIR)).revealed).to.eq(W20);
      expect((await state(id)).topShape).to.eq(CIR);
    });

    it("requires a valid called shape", async function () {
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      const addr = await game.getAddress();
      const enc = await fhevm.createEncryptedInput(addr, p0.address).add8(0).encrypt();
      await (await game.connect(p0).play(id, enc.handles[0], enc.inputProof)).wait();
      const { value, proof } = await publicReveal(await game.getPending(id));
      await expect(game.connect(p0).finalizePlay(id, value, proof, 0)).to.be.revertedWithCustomError(game, "BadShape");
      await expect(game.connect(p0).finalizePlay(id, value, proof, WHOT)).to.be.revertedWithCustomError(
        game,
        "BadShape",
      );
      await (await game.connect(p0).finalizePlay(id, value, proof, CRO)).wait();
    });
  });

  describe("special cards", function () {
    const h1 = [c(TRI, 4), c(STA, 4), c(SQU, 4), c(SQU, 5), c(STA, 3)];

    it("Pick Two: opponent draws two and the player goes again", async function () {
      const h0 = [c(CRO, 2), c(CRO, 5), c(CIR, 8), c(CIR, 10), c(CIR, 11)];
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13), [c(STA, 1), c(STA, 2)]));
      await playSlot(game, id, p0, 0);
      const s = await state(id);
      expect(s.count).to.deep.eq([4, 7]);
      expect(s.turn).to.eq(0);
      expect((await decryptHand(game, id, 1, p1)).slice(5)).to.deep.eq([c(STA, 1), c(STA, 2)]);
    });

    it("Hold On: the player goes again", async function () {
      const h0 = [c(CRO, 1), c(CRO, 5), c(CIR, 8), c(CIR, 10), c(CIR, 11)];
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      await playSlot(game, id, p0, 0);
      const s = await state(id);
      expect(s.turn).to.eq(0);
      expect(s.count).to.deep.eq([4, 5]);
    });

    it("Suspension: the opponent misses a turn", async function () {
      const h0 = [c(CRO, 8), c(CRO, 5), c(CIR, 8), c(CIR, 10), c(CIR, 11)];
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      await playSlot(game, id, p0, 0);
      const s = await state(id);
      expect(s.turn).to.eq(0);
      expect(s.count).to.deep.eq([4, 5]);
    });

    it("a plain card passes the turn", async function () {
      const h0 = [c(CRO, 7), c(CRO, 5), c(CIR, 8), c(CIR, 10), c(CIR, 11)];
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13)));
      await playSlot(game, id, p0, 0);
      expect((await state(id)).turn).to.eq(1);
    });

    it("General Market: the opponent draws one and the player goes again", async function () {
      const h0 = [c(CRO, 14), c(CRO, 5), c(CIR, 8), c(CIR, 10), c(CIR, 11)];
      const id = await setupGame(game, p0, p1, buildDeck(h0, h1, c(CRO, 13), [c(STA, 7)]));
      await playSlot(game, id, p0, 0);
      expect((await game.queryFilter(game.filters.CardsDrawn(id, 1))).length).to.eq(1);
      const s = await state(id);
      expect(s.count).to.deep.eq([4, 6]);
      expect(s.turn).to.eq(0);
    });
  });

  describe("turn flow and endings", function () {
    it("going to market draws one card and passes the turn", async function () {
      const id = await setupGame(
        game,
        p0,
        p1,
        buildDeck([33, 34, 35, 36, 37], [65, 66, 67, 68, 69], c(CRO, 13), [c(STA, 2)]),
      );
      await (await game.connect(p0).drawCard(id)).wait();
      const s = await state(id);
      expect(s.count).to.deep.eq([6, 5]);
      expect(s.turn).to.eq(1);
      expect((await decryptHand(game, id, 0, p0))[5]).to.eq(c(STA, 2));
    });

    it("emptying your hand wins", async function () {
      // p0 chains Hold On cards and ends on a plain card.
      const h0 = [c(CRO, 1), c(CRO, 8), c(TRI, 8), c(TRI, 1), c(TRI, 5)];
      const id = await setupGame(game, p0, p1, buildDeck(h0, [65, 66, 67, 68, 69], c(CRO, 13)));
      for (let i = 0; i < 5; i++) await playSlot(game, id, p0, i);
      const s = await state(id);
      expect(s.status).to.eq(Status.Finished);
      expect(s.winner).to.eq(0);
      expect(s.count[0]).to.eq(0);
      await expect(game.connect(p1).drawCard(id)).to.be.revertedWithCustomError(game, "BadStatus");
    });

    it("a play with a full 24-slot hand stays inside the limits", async function () {
      const id = await setupGame(game, p0, p1, buildDeck([33, 34, 35, 36, 37], [65, 66, 67, 68, 69], c(STA, 13)));
      // 19 market draws each, alternating, brings both hands to 24 slots.
      for (let i = 0; i < 38; i++) await (await game.connect(i % 2 ? p1 : p0).drawCard(id)).wait();
      expect((await game.getHand(id, 0)).length).to.eq(24);
      const addr = await game.getAddress();
      const enc = await fhevm.createEncryptedInput(addr, p0.address).add8(23).encrypt();
      const rc = await (await game.connect(p0).play(id, enc.handles[0], enc.inputProof)).wait();
      const hcu = fhevm.computeTransactionHCU(rc!);
      console.log(`      24-slot play: gas ${rc!.gasUsed}, HCU ${hcu.globalHCU}, depth ${hcu.maxHCUDepth}`);
      expect(rc!.gasUsed).to.be.lt(16_777_216n);
      expect(hcu.globalHCU).to.be.lt(20_000_000);
      expect(hcu.maxHCUDepth).to.be.lt(5_000_000);
    });

    it("market exhaustion reveals only encrypted hand totals and the lower total wins", async function () {
      const id = await setupGame(game, p0, p1, buildDeck([33, 34, 35, 36, 37], [65, 66, 67, 68, 69], c(CRO, 13)));
      let turn = 0;
      while ((await state(id)).status === Status.Playing) {
        await (await game.connect(turn === 0 ? p0 : p1).drawCard(id)).wait();
        turn = 1 - turn;
      }
      expect((await state(id)).status).to.eq(Status.AwaitScores);
      const hand0 = await decryptHand(game, id, 0, p0);
      const hand1 = await decryptHand(game, id, 1, p1);
      const sum = (h: number[]) => h.reduce((a, x) => a + (x & 31), 0);
      const [s0, s1] = await game.getScores(id);
      const r = await fhevm.publicDecrypt([s0, s1]);
      const v0 = Number(r.clearValues[s0 as `0x${string}`]);
      const v1 = Number(r.clearValues[s1 as `0x${string}`]);
      expect(v0).to.eq(sum(hand0));
      expect(v1).to.eq(sum(hand1));
      await expect(game.finalizeScores(id, v0 + 1, v1, r.decryptionProof)).to.be.reverted;
      await (await game.finalizeScores(id, v0, v1, r.decryptionProof)).wait();
      const s = await state(id);
      expect(s.status).to.eq(Status.Finished);
      expect(s.winner).to.eq(v0 < v1 ? 0 : v1 < v0 ? 1 : 2);
    });

    it("a stalled player loses on timeout, but not before", async function () {
      const id = await setupGame(game, p0, p1, buildDeck([33, 34, 35, 36, 37], [65, 66, 67, 68, 69], c(CRO, 13)));
      await expect(game.connect(p1).claimTimeout(id)).to.be.revertedWithCustomError(game, "TooEarly");
      await expect(game.connect(p0).claimTimeout(id)).to.be.revertedWithCustomError(game, "NotPlayer");
      await time.increase(3601);
      await (await game.connect(p1).claimTimeout(id)).wait();
      const s = await state(id);
      expect(s.status).to.eq(Status.Finished);
      expect(s.winner).to.eq(1);
    });
  });
});
