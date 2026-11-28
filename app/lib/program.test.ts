import { createHash } from "node:crypto";
import { BN } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import {
  buildCreditDepositIx,
  buildDepositIx,
  buildDrawIx,
  buildFundPrizeIx,
  buildRearmDrawIx,
  buildStartDrawIx,
  buildWithdrawIx,
  drawRecordAddress,
  getProgram,
  IDL,
  nextCrankStep,
  POOL_ADDRESS,
  toDrawRecordView,
  toPoolView,
  type PoolView,
} from "./program";
import { findVaultAta } from "./pda";

// No network access: the connection is only needed to construct the provider.
const connection = new Connection("http://127.0.0.1:8899");
const program = getProgram(connection);
const mint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const disc = (name: string) => [...createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)];

function pool(overrides: Partial<PoolView> = {}): PoolView {
  return {
    address: POOL_ADDRESS.toBase58(),
    poolId: BigInt(1),
    authority: Keypair.generate().publicKey.toBase58(),
    relayer: Keypair.generate().publicKey.toBase58(),
    mint: mint.toBase58(),
    vault: findVaultAta(POOL_ADDRESS, mint).toBase58(),
    totalPrincipal: BigInt(5_000_000),
    prizePot: BigInt(1_000_000),
    drawIntervalSecs: 604800,
    nextDrawAt: 1_000,
    status: "open",
    targetSlot: BigInt(0),
    snapshotTotal: BigInt(0),
    round: 2,
    lastWinner: PublicKey.default.toBase58(),
    lastPrize: BigInt(0),
    savers: [],
    ...overrides,
  };
}

describe("program client against the IDL", () => {
  it("builds instructions with Anchor discriminators", async () => {
    const owner = Keypair.generate().publicKey;
    const deposit = await buildDepositIx(program, { owner, pool: pool(), amount: BigInt(1_000_000) });
    expect([...deposit.data.subarray(0, 8)]).toEqual(disc("deposit"));
    expect(deposit.data.readBigUInt64LE(8)).toBe(BigInt(1_000_000));
    expect(deposit.keys.find((k) => k.isSigner)?.pubkey.equals(owner)).toBe(true);

    const relayer = Keypair.generate().publicKey;
    const withdraw = await buildWithdrawIx(program, { signer: relayer, owner, pool: pool(), amount: BigInt(5) });
    expect([...withdraw.data.subarray(0, 8)]).toEqual(disc("withdraw"));
    expect(withdraw.keys.some((k) => k.pubkey.equals(owner) && !k.isSigner)).toBe(true);

    const credit = await buildCreditDepositIx(program, {
      relayer,
      pool: pool(),
      owner,
      amount: BigInt(250_000),
      paymentId: new Uint8Array(32).fill(7),
    });
    expect([...credit.data.subarray(0, 8)]).toEqual(disc("credit_deposit"));
    expect(credit.data.length).toBe(8 + 32 + 8 + 32);

    const start = await buildStartDrawIx(program, { caller: relayer, pool: pool() });
    expect([...start.data]).toEqual(disc("start_draw"));
    const draw = await buildDrawIx(program, { caller: relayer, pool: pool({ status: "drawing" }) });
    expect([...draw.data]).toEqual(disc("draw"));
    expect(draw.keys.some((k) => k.pubkey.equals(drawRecordAddress(3)))).toBe(true); // round 2 -> record 3

    const rearm = await buildRearmDrawIx(program, { caller: relayer, pool: pool({ status: "drawing" }) });
    expect([...rearm.data]).toEqual(disc("rearm_draw"));
    const fund = await buildFundPrizeIx(program, { funder: owner, pool: pool(), amount: BigInt(1) });
    expect([...fund.data.subarray(0, 8)]).toEqual(disc("fund_prize"));
  });

  it("knows the accounts and events the app reads", () => {
    const names = (list: { name: string }[] | undefined) => (list ?? []).map((x) => x.name.toLowerCase());
    expect(names(IDL.accounts)).toEqual(expect.arrayContaining(["pool", "drawrecord", "creditreceipt"]));
    expect(names(IDL.events)).toEqual(expect.arrayContaining(["deposited", "withdrawn", "drawcompleted"]));
  });

  it("decodes a DrawRecord account encoded with the same IDL", async () => {
    const winner = Keypair.generate().publicKey;
    const raw = {
      pool: POOL_ADDRESS,
      round: 3,
      targetSlot: new BN(100),
      hashSlot: new BN(101),
      slotHash: Array.from({ length: 32 }, (_, i) => i),
      random: Array.from({ length: 32 }, (_, i) => 255 - i),
      snapshotTotal: new BN(7),
      ticket: new BN(5),
      winnerIndex: 1,
      winner,
      prize: new BN(42),
      drawnAt: new BN(1_800_000_000),
      savers: [
        { owner: Keypair.generate().publicKey, balance: new BN(3) },
        { owner: winner, balance: new BN(4) },
      ],
    };
    const data = await program.coder.accounts.encode("drawRecord", raw);
    const view = toDrawRecordView(drawRecordAddress(3), program.coder.accounts.decode("drawRecord", data));
    expect(view.round).toBe(3);
    expect(view.slotHash[31]).toBe(31);
    expect(view.winner).toBe(winner.toBase58());
    expect(view.savers.map((s) => s.balance)).toEqual([BigInt(3), BigInt(4)]);
  });

  it("decodes a Pool account encoded with the same IDL", async () => {
    const saver = Keypair.generate().publicKey;
    const raw = {
      poolId: new BN(1),
      authority: saver,
      relayer: saver,
      mint,
      vault: findVaultAta(POOL_ADDRESS, mint),
      bump: 255,
      totalPrincipal: new BN(3_000_000),
      prizePot: new BN(420_000),
      drawIntervalSecs: new BN(604800),
      nextDrawAt: new BN(1_800_000_000),
      status: { drawing: {} },
      targetSlot: new BN(123),
      snapshotTotal: new BN(3_000_000),
      round: 4,
      lastWinner: saver,
      lastPrize: new BN(1),
      savers: [{ owner: saver, balance: new BN(3_000_000), totalWon: new BN(9) }],
    };
    const data = await program.coder.accounts.encode("pool", raw);
    const decoded = program.coder.accounts.decode("pool", data);
    const view = toPoolView(POOL_ADDRESS, decoded);
    expect(view.status).toBe("drawing");
    expect(view.prizePot).toBe(BigInt(420_000));
    expect(view.savers[0]).toEqual({ owner: saver.toBase58(), balance: BigInt(3_000_000), totalWon: BigInt(9) });
    expect(IDL.address).toBe(program.programId.toBase58());
  });

  it("decides the next crank step", () => {
    expect(nextCrankStep(pool(), 999, BigInt(0))).toBeNull();
    expect(nextCrankStep(pool(), 1_000, BigInt(0))).toBe("start_draw");
    expect(nextCrankStep(pool({ prizePot: BigInt(0) }), 5_000, BigInt(0))).toBeNull();
    expect(nextCrankStep(pool({ status: "drawing", targetSlot: BigInt(50) }), 0, BigInt(50))).toBeNull();
    expect(nextCrankStep(pool({ status: "drawing", targetSlot: BigInt(50) }), 0, BigInt(51))).toBe("draw");
  });
});
