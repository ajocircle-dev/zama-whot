import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { WhotGameHarness } from "../types";

export const CIR = 1,
  TRI = 2,
  CRO = 3,
  SQU = 4,
  STA = 5,
  WHOT = 6;
export const c = (shape: number, num: number) => shape * 32 + num;
export const W20 = c(WHOT, 20);

export enum Status {
  None,
  Shuffling,
  AwaitStartCard,
  Playing,
  AwaitPlayReveal,
  AwaitScores,
  Finished,
}

/** Deck for the harness: seat 0 gets hand0, seat 1 gets hand1 (dealt alternately), then the
 * start card, then `market` in draw order, padded with circle 3s. */
export function buildDeck(hand0: number[], hand1: number[], start: number, market: number[] = []): number[] {
  const d: number[] = [];
  for (let i = 0; i < 5; i++) d.push(hand0[i], hand1[i]);
  d.push(start, ...market);
  while (d.length < 54) d.push(c(CIR, 3));
  return d;
}

export async function publicReveal(handle: string) {
  const r = await fhevm.publicDecrypt([handle]);
  return { value: Number(r.clearValues[handle as `0x${string}`]), proof: r.decryptionProof };
}

export async function decryptHand(game: WhotGameHarness, gameId: bigint, seat: number, who: HardhatEthersSigner) {
  const handles = await game.getHand(gameId, seat);
  const addr = await game.getAddress();
  const out: number[] = [];
  for (const h of handles) out.push(Number(await fhevm.userDecryptEuint(FhevmType.euint8, h, addr, who)));
  return out;
}

export async function deploy() {
  const f = await ethers.getContractFactory("WhotGameHarness");
  const game = (await f.deploy()) as unknown as WhotGameHarness;
  return game;
}

/** Create a game with a fixed deck, deal and reveal the start card. */
export async function setupGame(
  game: WhotGameHarness,
  p0: HardhatEthersSigner,
  p1: HardhatEthersSigner,
  deck: number[],
): Promise<bigint> {
  await (await game.connect(p0).createGame(p1.address)).wait();
  const id = await game.gameCount();
  await (await game.connect(p0).debugSetDeck(id, deck)).wait();
  await (await game.connect(p0).deal(id)).wait();
  const { value, proof } = await publicReveal(await game.getPending(id));
  await (await game.finalizeStartCard(id, value, proof)).wait();
  return id;
}

/** Play the card in `slot` (encrypted) and finalize with the revealed value. */
export async function playSlot(
  game: WhotGameHarness,
  id: bigint,
  who: HardhatEthersSigner,
  slot: number,
  declaredShape = 0,
) {
  const addr = await game.getAddress();
  const enc = await fhevm.createEncryptedInput(addr, who.address).add8(slot).encrypt();
  const tx = await game.connect(who).play(id, enc.handles[0], enc.inputProof);
  const rc = await tx.wait();
  const { value, proof } = await publicReveal(await game.getPending(id));
  const tx2 = await game.connect(who).finalizePlay(id, value, proof, declaredShape);
  const rc2 = await tx2.wait();
  return { revealed: value, playGas: rc!.gasUsed, finalizeGas: rc2!.gasUsed };
}
