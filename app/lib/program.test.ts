import { createHash } from "node:crypto";
import { BN } from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import * as C from "./constants";
import { humanizeError, mayUseFallback, PROGRAM_ERRORS, programErrorName } from "./errors";
import {
  buildCreditDepositIx,
  buildDepositIx,
  buildDrawIx,
  buildFundPrizeIx,
  buildInitializePoolIx,
  buildRearmDrawIx,
  buildStartDrawIx,
  buildSweepDepositIx,
  buildWithdrawIx,
  canRearm,
  circleFilters,
  depositBoxFor,
  drawRecordAddress,
  fetchCircles,
  getProgram,
  IDL,
  nextCrankStep,
  POOL_ADDRESS,
  POOL_CREATOR_OFFSET,
  POOL_DISCRIMINATOR,
  PROGRAM_ID,
  toDrawRecordView,
  toPoolView,
  type PoolView,
} from "./program";
import { findDepositBoxAta, findDepositBoxPda, findPoolPda, findVaultAta } from "./pda";

// No network access: the connection is only needed to construct the provider.
const connection = new Connection("http://127.0.0.1:8899");
const program = getProgram(connection);
const mint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const disc = (name: string) => [...createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)];

function pool(overrides: Partial<PoolView> = {}): PoolView {
  const creator = Keypair.generate().publicKey.toBase58();
  return {
    address: POOL_ADDRESS.toBase58(),
    poolId: BigInt(1),
    authority: creator,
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
    creator,
    name: "Family Circle",
    savers: [],
    ...overrides,
  };
}

/** A raw Pool as the coder takes it. Every field of the IDL is set. */
function rawPool(p: { creator: PublicKey; name: string; savers?: number; poolId?: number }) {
  const owner = Keypair.generate().publicKey;
  return {
    poolId: new BN(p.poolId ?? 1),
    authority: p.creator,
    relayer: owner,
    mint,
    vault: findVaultAta(POOL_ADDRESS, mint),
    bump: 255,
    totalPrincipal: new BN(3_000_000),
    prizePot: new BN(420_000),
    drawIntervalSecs: new BN(604800),
    nextDrawAt: new BN(1_800_000_000),
    status: { drawing: {} },
    targetSlot: new BN(123),
    snapshotTotal: new BN(2_000_000),
    round: 4,
    lastWinner: owner,
    lastPrize: new BN(1),
    creator: p.creator,
    name: p.name,
    savers: Array.from({ length: p.savers ?? 1 }, (_, i) => ({
      owner: i === 0 ? owner : Keypair.generate().publicKey,
      balance: new BN(3_000_000),
      totalWon: new BN(9),
      fresh: new BN(1_000_000),
      managed: true,
    })),
  };
}

/** coder.accounts.encode() uses a 1000-byte buffer, too small for a full pool: encode with the same layout into a larger one. */
function encodeLarge(name: string, value: unknown): Buffer {
  const coder = program.coder.accounts as unknown as {
    accountLayouts: Map<string, { layout: { encode(src: unknown, b: Buffer): number } }>;
    accountDiscriminator(name: string): Buffer;
  };
  const buffer = Buffer.alloc(16_384);
  const length = coder.accountLayouts.get(name)!.layout.encode(value, buffer);
  return Buffer.concat([coder.accountDiscriminator(name), buffer.subarray(0, length)]);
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

  it("builds initialize_pool(pool_id, name, draw_interval_secs, relayer) for a new circle", async () => {
    const authority = Keypair.generate().publicKey;
    const relayer = Keypair.generate().publicKey;
    const poolId = BigInt("18446744073709551615"); // u64::MAX survives the trip
    const name = "Café Club 🎉"; // 9 ASCII + é (2 bytes) + space + emoji (4 bytes) = 15 bytes
    const ix = await buildInitializePoolIx(program, { authority, poolId, name, drawIntervalSecs: 120, relayer, mint });

    expect(ix.programId.equals(PROGRAM_ID)).toBe(true);
    expect([...ix.data.subarray(0, 8)]).toEqual(disc("initialize_pool"));
    const nameBytes = Buffer.from(name, "utf8");
    expect(nameBytes.length).toBe(15);
    expect(ix.data.length).toBe(8 + 8 + 4 + nameBytes.length + 8 + 32);
    expect(ix.data.readBigUInt64LE(8)).toBe(poolId);
    expect(ix.data.readUInt32LE(16)).toBe(nameBytes.length);
    expect(ix.data.subarray(20, 20 + nameBytes.length).toString("utf8")).toBe(name);
    expect(ix.data.readBigInt64LE(20 + nameBytes.length)).toBe(BigInt(120));
    expect(new PublicKey(ix.data.subarray(28 + nameBytes.length)).equals(relayer)).toBe(true);

    const address = findPoolPda(PROGRAM_ID, poolId);
    const keys = ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]);
    expect(keys).toEqual([
      [authority.toBase58(), true, true],
      [address.toBase58(), false, true],
      [mint.toBase58(), false, false],
      [getAssociatedTokenAddressSync(mint, address, true).toBase58(), false, true],
      [TOKEN_PROGRAM_ID.toBase58(), false, false],
      [ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), false, false],
      [SystemProgram.programId.toBase58(), false, false],
    ]);
  });

  it("funds the prize of a circle that is created in the same transaction", async () => {
    const funder = Keypair.generate().publicKey;
    const address = findPoolPda(PROGRAM_ID, BigInt(77));
    const vault = findVaultAta(address, mint);
    const ix = await buildFundPrizeIx(program, {
      funder,
      pool: { address: address.toBase58(), mint: mint.toBase58(), vault: vault.toBase58() },
      amount: BigInt(5_000_000),
    });
    expect([...ix.data.subarray(0, 8)]).toEqual(disc("fund_prize"));
    expect(ix.data.readBigUInt64LE(8)).toBe(BigInt(5_000_000));
    expect(ix.keys.map((k) => k.pubkey.toBase58())).toEqual(
      expect.arrayContaining([address.toBase58(), vault.toBase58(), getAssociatedTokenAddressSync(mint, funder).toBase58()]),
    );
  });

  it("builds sweep_deposit(owner) for the owner's deposit box, which anyone can pay for", async () => {
    const payer = Keypair.generate().publicKey;
    const owner = Keypair.generate().publicKey;
    const p = pool();
    const ix = await buildSweepDepositIx(program, { payer, pool: p, owner });
    expect([...ix.data.subarray(0, 8)]).toEqual(disc("sweep_deposit"));
    expect(ix.data.length).toBe(8 + 32);
    expect(new PublicKey(ix.data.subarray(8)).equals(owner)).toBe(true);

    // The box is PDA ["deposit", pool, owner]; its token account is ATA(box, mint).
    const box = PublicKey.findProgramAddressSync(
      [Buffer.from("deposit"), POOL_ADDRESS.toBuffer(), owner.toBuffer()],
      PROGRAM_ID,
    )[0];
    expect(findDepositBoxPda(PROGRAM_ID, POOL_ADDRESS, owner).equals(box)).toBe(true);
    const boxAta = getAssociatedTokenAddressSync(mint, box, true);
    expect(findDepositBoxAta(box, mint).equals(boxAta)).toBe(true);
    expect(depositBoxFor(p, owner).address.equals(box)).toBe(true);
    expect(depositBoxFor(p, owner).tokenAccount.equals(boxAta)).toBe(true);

    const keys = ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]);
    expect(keys).toEqual([
      [payer.toBase58(), true, false],
      [POOL_ADDRESS.toBase58(), false, true],
      [mint.toBase58(), false, false],
      [p.vault, false, true],
      [box.toBase58(), false, false],
      [boxAta.toBase58(), false, true],
      [TOKEN_PROGRAM_ID.toBase58(), false, false],
    ]);

    // Anchor derives the same box from the IDL's seeds when it is left out.
    const resolved = await program.methods
      .sweepDeposit(owner)
      .accountsPartial({
        payer,
        pool: POOL_ADDRESS,
        mint,
        vault: new PublicKey(p.vault),
        depositTokenAccount: boxAta,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();
    expect(resolved.keys[4].pubkey.equals(box)).toBe(true);

    // Every owner has their own box, in every circle.
    const other = Keypair.generate().publicKey;
    expect(findDepositBoxPda(PROGRAM_ID, POOL_ADDRESS, other).equals(box)).toBe(false);
    expect(findDepositBoxPda(PROGRAM_ID, findPoolPda(PROGRAM_ID, BigInt(99)), owner).equals(box)).toBe(false);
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
      hashSlotA: new BN(101),
      slotHashA: Array.from({ length: 32 }, (_, i) => i),
      hashSlotB: new BN(109),
      slotHashB: Array.from({ length: 32 }, (_, i) => 100 + i),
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
    expect(view.hashSlotA).toBe(BigInt(101));
    expect(view.slotHashA[31]).toBe(31);
    expect(view.hashSlotB).toBe(BigInt(109));
    expect(view.slotHashB[31]).toBe(131);
    expect(view.random[0]).toBe(255);
    expect(view.winner).toBe(winner.toBase58());
    expect(view.savers.map((s) => s.balance)).toEqual([BigInt(3), BigInt(4)]);
  });

  it("decodes a Pool account encoded with the same IDL, with its creator, name and fresh money", async () => {
    const creator = Keypair.generate().publicKey;
    const raw = rawPool({ creator, name: "Family Circle" });
    const data = await program.coder.accounts.encode("pool", raw);
    const decoded = program.coder.accounts.decode("pool", data);
    const view = toPoolView(POOL_ADDRESS, decoded);
    expect(view.status).toBe("drawing");
    expect(view.prizePot).toBe(BigInt(420_000));
    expect(view.creator).toBe(creator.toBase58());
    expect(view.name).toBe("Family Circle");
    expect(view.savers[0]).toEqual({
      owner: raw.savers[0].owner.toBase58(),
      balance: BigInt(3_000_000),
      totalWon: BigInt(9),
      fresh: BigInt(1_000_000),
      managed: true,
    });
    expect(IDL.address).toBe(program.programId.toBase58());
  });

  it("finds the creator at byte 238, and a full circle fits the account size", () => {
    const creator = Keypair.generate().publicKey;
    const data = encodeLarge("pool", rawPool({ creator, name: "x".repeat(C.MAX_NAME_LEN), savers: C.MAX_SAVERS }));
    expect([...data.subarray(0, 8)]).toEqual([...POOL_DISCRIMINATOR]);
    expect(new PublicKey(data.subarray(POOL_CREATOR_OFFSET, POOL_CREATOR_OFFSET + 32)).equals(creator)).toBe(true);
    // 8 + Pool::INIT_SPACE: the largest a Pool can be (64 savers, a 32-byte name).
    expect(data.length).toBe(C.POOL_ACCOUNT_SPACE);
  });

  it("lists circles with getProgramAccounts and skips accounts it cannot decode", async () => {
    const mine = Keypair.generate().publicKey;
    const a = findPoolPda(PROGRAM_ID, BigInt(7));
    const b = findPoolPda(PROGRAM_ID, BigInt(8));
    const calls: unknown[] = [];
    const fake = {
      getProgramAccounts: async (programId: PublicKey, config: unknown) => {
        calls.push({ programId: programId.toBase58(), config });
        return [
          { pubkey: a, account: { data: encodeLarge("pool", rawPool({ creator: mine, name: "Seven", poolId: 7 })) } },
          { pubkey: b, account: { data: encodeLarge("pool", rawPool({ creator: mine, name: "Eight", poolId: 8 })) } },
          { pubkey: Keypair.generate().publicKey, account: { data: Buffer.concat([Buffer.from(POOL_DISCRIMINATOR), Buffer.alloc(10)]) } },
        ];
      },
    } as unknown as Connection;

    const circles = await fetchCircles(fake, { creator: mine });
    expect(circles.map((c) => [c.address, c.name, c.poolId])).toEqual([
      [a.toBase58(), "Seven", BigInt(7)],
      [b.toBase58(), "Eight", BigInt(8)],
    ]);
    expect(calls).toEqual([
      {
        programId: PROGRAM_ID.toBase58(),
        config: {
          commitment: "confirmed",
          filters: [
            { memcmp: { offset: 0, bytes: bs58.encode(POOL_DISCRIMINATOR) } },
            { memcmp: { offset: 238, bytes: mine.toBase58() } },
          ],
        },
      },
    ]);
    expect(circleFilters()).toHaveLength(1);
  });

  it("decides the next crank step", () => {
    expect(nextCrankStep(pool(), 999, BigInt(0))).toBeNull();
    expect(nextCrankStep(pool(), 1_000, BigInt(0))).toBe("start_draw");
    expect(nextCrankStep(pool({ prizePot: BigInt(0) }), 5_000, BigInt(0))).toBeNull();
    // `draw` needs both hashes: the clock must be past target_slot + LEADER_GAP_SLOTS (8).
    const drawing = pool({ status: "drawing", targetSlot: BigInt(50) });
    expect(nextCrankStep(drawing, 0, BigInt(51))).toBeNull();
    expect(nextCrankStep(drawing, 0, BigInt(58))).toBeNull();
    expect(nextCrankStep(drawing, 0, BigInt(59))).toBe("draw");
    expect(canRearm(drawing, BigInt(58))).toBe(false);
    expect(canRearm(drawing, BigInt(59))).toBe(true);
    expect(canRearm(pool(), BigInt(10_000))).toBe(false);
  });
});

describe("app constants and errors follow the synced IDL", () => {
  const idlConstant = (name: string) => IDL.constants?.find((c) => c.name === name)?.value;

  it("uses the program's limits", () => {
    expect(String(C.MIN_DEPOSIT)).toBe(idlConstant("MIN_DEPOSIT"));
    expect(String(C.MAX_SAVERS)).toBe(idlConstant("MAX_SAVERS"));
    expect(String(C.MAX_NAME_LEN)).toBe(idlConstant("MAX_NAME_LEN"));
    expect(String(C.MIN_DRAW_INTERVAL_SECS)).toBe(idlConstant("MIN_DRAW_INTERVAL_SECS"));
    expect(String(C.MAX_DRAW_INTERVAL_SECS)).toBe(idlConstant("MAX_DRAW_INTERVAL_SECS"));
    expect(String(C.DRAW_DELAY_SLOTS)).toBe(idlConstant("DRAW_DELAY_SLOTS"));
    expect(String(C.LEADER_GAP_SLOTS)).toBe(idlConstant("LEADER_GAP_SLOTS"));
    expect(idlConstant("REARM_AFTER_SLOTS")).toBeUndefined(); // removed: rearm follows DrawExpired
  });

  it("derives PDAs from the program's seeds", () => {
    const seed = (name: string) => JSON.parse(idlConstant(name) ?? "null") as number[];
    expect(seed("POOL_SEED")).toEqual([...Buffer.from(C.POOL_SEED)]);
    expect(seed("RECEIPT_SEED")).toEqual([...Buffer.from(C.RECEIPT_SEED)]);
    expect(seed("DRAW_SEED")).toEqual([...Buffer.from(C.DRAW_SEED)]);
    expect(seed("DEPOSIT_SEED")).toEqual([...Buffer.from(C.DEPOSIT_SEED)]);
  });

  it("has a friendly message for every program error, in code order", () => {
    const idlErrors = (IDL.errors ?? []).map((e) => [e.code, e.name]);
    expect(PROGRAM_ERRORS.map((e, i) => [6000 + i, e.name])).toEqual(idlErrors);
    for (const e of PROGRAM_ERRORS) expect(e.message.length).toBeGreaterThan(10);
  });

  it("names errors from Anchor logs, hex codes and JSON codes", () => {
    expect(programErrorName("Program log: AnchorError ... Error Code: InvalidName. Error Number: 6018.")).toBe("InvalidName");
    expect(programErrorName("custom program error: 0x1781")).toBe("RemainderTooSmall"); // 6017
    expect(programErrorName('{"InstructionError":[0,{"Custom":6015}]}')).toBe("InvalidDrawInterval");
    expect(humanizeError(new Error("custom program error: 0x1782"))).toMatch(/1 to 32 characters/); // 6018
    expect(humanizeError(new Error("Allocate: account Address { ... } already in use"))).toMatch(/just taken/);
    expect(programErrorName("custom program error: 0x1783")).toBe("DepositBoxEmpty"); // 6019
    expect(humanizeError(new Error("Error Code: DepositBoxEmpty. Error Number: 6019."))).toMatch(/deposit box/);
  });

  it("falls back to the server's deposit address only when nothing was sent and another address could help", () => {
    // Pollar refusing the deposit box (an off-curve address) while building: nothing was submitted.
    expect(mayUseFallback({ code: "SDK_TX_BUILD_ERROR" })).toBe(true);
    expect(mayUseFallback({})).toBe(true);
    // Submitted (it has a hash) or maybe still landing: never pay a second time.
    expect(mayUseFallback({ hash: "5xyz", code: "TX_FAILED" })).toBe(false);
    expect(mayUseFallback({ code: "TX_SUBMIT_UNCONFIRMED" })).toBe(false);
    expect(mayUseFallback({ code: "SDK_NETWORK_TIMEOUT" })).toBe(false);
    // The user or the account is the problem, whatever the address.
    for (const code of ["SDK_CONFIRMATION_DECLINED", "TX_INSUFFICIENT_BALANCE", "SDK_AUTH_TOKEN_EXPIRED", "POLLAR_NOT_CONFIGURED"]) {
      expect(mayUseFallback({ code })).toBe(false);
    }
  });
});
