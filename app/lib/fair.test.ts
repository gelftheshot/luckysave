import { createHash } from "node:crypto";
import { BN } from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { describe, expect, it } from "vitest";
import {
  buildCloseFairDrawIx,
  buildCommitFairDrawIx,
  buildCreateFairDrawIx,
  buildEnterFairDrawIx,
  buildFundFairDrawIx,
  buildPayFairWinnerIx,
  buildRearmFairDrawIx,
  buildRemoveEntrantIx,
  buildRevealFairDrawIx,
  checkCriteria,
  checkFairName,
  entryProblem,
  entryTxProblem,
  FAIR_ACCOUNT_SPACE,
  FAIR_DRAW_DISCRIMINATOR,
  FAIR_PAYOUT_GRACE_SECS,
  FAIR_REARMS_OFFSET,
  FAIR_SEED,
  FAIR_VIA_RELAYER,
  FAIR_VIA_SELF,
  fairCloseState,
  fairDrawFilters,
  fairDrawFromJson,
  fairDrawToJson,
  fairRecipients,
  fairStage,
  fairTitle,
  fetchFairDraw,
  fetchFairDraws,
  findFairDrawPda,
  findFairVaultAta,
  fundingShortfall,
  lockWinners,
  MAX_CRITERIA_LEN,
  MAX_FAIR_ENTRANTS,
  MAX_FAIR_OPEN_SECS,
  MAX_FAIR_REMOVED,
  MAX_FAIR_WINNERS,
  nextFairStep,
  parseFairDrawAddress,
  randomDrawId,
  reasonHash,
  requiredFunding,
  unpaidWinnerIndexes,
  type FairDrawView,
} from "./fair";
import { getProgram, IDL, PROGRAM_ID } from "./program";

// No network access: the connection is only needed to construct the provider.
const program = getProgram(new Connection("http://127.0.0.1:8899"));
const mint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const disc = (name: string) => [...createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)];
const keyOf = (seed: number) => new PublicKey(new Uint8Array(32).fill(seed));
const USD = BigInt(1_000_000);

const ORGANIZER = Keypair.generate().publicKey;
const DRAW_ID = BigInt(42);
const ADDRESS = findFairDrawPda(ORGANIZER, DRAW_ID);
const VAULT = findFairVaultAta(ADDRESS, mint);

function draw(overrides: Partial<FairDrawView> = {}): FairDrawView {
  return {
    address: ADDRESS.toBase58(),
    organizer: ORGANIZER.toBase58(),
    drawId: DRAW_ID,
    relayer: keyOf(9).toBase58(),
    mint: mint.toBase58(),
    vault: VAULT.toBase58(),
    status: "open",
    amountPerWinner: BigInt(2) * USD,
    winnersWanted: 3,
    closesAt: 1_000,
    createdAt: 500,
    committedAt: 0,
    revealedAt: 0,
    listHash: new Uint8Array(32),
    targetSlot: BigInt(0),
    hashSlotA: BigInt(0),
    slotHashA: new Uint8Array(32),
    hashSlotB: BigInt(0),
    slotHashB: new Uint8Array(32),
    random: new Uint8Array(32),
    rearms: 0,
    name: "Study grants",
    criteria: "Students in any accredited course",
    entrants: [1, 2, 3, 4, 5].map((i) => ({ wallet: keyOf(i).toBase58(), via: i % 2 })),
    winners: [],
    paid: [],
    removed: [],
    ...overrides,
  };
}

/** The coder's encode() uses a 1000-byte buffer, too small for a FairDraw: encode with the same layout into a larger one. */
function encodeFairDraw(value: Record<string, unknown>): Buffer {
  const coder = program.coder.accounts as unknown as {
    accountLayouts: Map<string, { layout: { encode(src: unknown, b: Buffer): number } }>;
    accountDiscriminator(name: string): Buffer;
  };
  const buffer = Buffer.alloc(16_384);
  const length = coder.accountLayouts.get("fairDraw")!.layout.encode(value, buffer);
  return Buffer.concat([coder.accountDiscriminator("fairDraw"), buffer.subarray(0, length)]);
}

function rawFairDraw(
  p: { entrants?: number; winners?: number[]; removed?: number; name?: string; criteria?: string; status?: string; rearms?: number } = {},
) {
  const entrants = Array.from({ length: p.entrants ?? 3 }, (_, i) => ({ wallet: Keypair.generate().publicKey, via: i % 2 }));
  const winners = p.winners ?? [];
  return {
    organizer: ORGANIZER,
    drawId: new BN(DRAW_ID.toString()),
    relayer: keyOf(9),
    mint,
    vault: VAULT,
    bump: 254,
    status: { [p.status ?? "revealed"]: {} },
    amountPerWinner: new BN(2_000_000),
    winnersWanted: 3,
    closesAt: new BN(1_000),
    createdAt: new BN(500),
    committedAt: new BN(1_001),
    revealedAt: new BN(1_010),
    listHash: Array.from({ length: 32 }, (_, i) => i),
    targetSlot: new BN(100),
    hashSlotA: new BN(100),
    slotHashA: Array.from({ length: 32 }, (_, i) => 32 + i),
    hashSlotB: new BN(108),
    slotHashB: Array.from({ length: 32 }, (_, i) => 64 + i),
    random: Array.from({ length: 32 }, (_, i) => 255 - i),
    rearms: p.rearms ?? 0,
    name: p.name ?? "Study grants",
    criteria: p.criteria ?? "Students",
    entrants,
    winners,
    paid: winners.map((_, i) => i === 0),
    removed: Array.from({ length: p.removed ?? 0 }, () => Keypair.generate().publicKey),
  };
}

describe("constants and layout follow the synced IDL", () => {
  const idlConstant = (name: string) => IDL.constants?.find((c) => c.name === name)?.value;

  it("uses the program's limits and seed", () => {
    expect(JSON.parse(idlConstant("FAIR_SEED") ?? "null")).toEqual([...Buffer.from(FAIR_SEED)]);
    expect(String(MAX_FAIR_ENTRANTS)).toBe(idlConstant("MAX_FAIR_ENTRANTS"));
    expect(String(MAX_FAIR_WINNERS)).toBe(idlConstant("MAX_FAIR_WINNERS"));
    expect(String(MAX_CRITERIA_LEN)).toBe(idlConstant("MAX_CRITERIA_LEN"));
    expect(String(MAX_FAIR_REMOVED)).toBe(idlConstant("MAX_FAIR_REMOVED"));
    expect(String(MAX_FAIR_OPEN_SECS)).toBe(idlConstant("MAX_FAIR_OPEN_SECS"));
    expect(String(FAIR_PAYOUT_GRACE_SECS)).toBe(idlConstant("FAIR_PAYOUT_GRACE_SECS"));
    expect(String(FAIR_VIA_SELF)).toBe(idlConstant("FAIR_VIA_SELF"));
    expect(String(FAIR_VIA_RELAYER)).toBe(idlConstant("FAIR_VIA_RELAYER"));
    const accountDisc = [...createHash("sha256").update("account:FairDraw").digest().subarray(0, 8)];
    expect([...FAIR_DRAW_DISCRIMINATOR]).toEqual(accountDisc);
  });

  it("derives the PDA from ['fair', organizer, u64_le(draw_id)] and the vault as its ATA", () => {
    const expected = PublicKey.findProgramAddressSync(
      [Buffer.from("fair"), ORGANIZER.toBuffer(), new BN(42).toArrayLike(Buffer, "le", 8)],
      PROGRAM_ID,
    )[0];
    expect(ADDRESS.equals(expected)).toBe(true);
    expect(VAULT.equals(getAssociatedTokenAddressSync(mint, ADDRESS, true))).toBe(true);
    // Two organizers can both use draw id 42.
    expect(findFairDrawPda(Keypair.generate().publicKey, DRAW_ID).equals(ADDRESS)).toBe(false);
    expect(() => findFairDrawPda(ORGANIZER, BigInt(-1))).toThrow(/u64/);
    expect(randomDrawId()).toBeGreaterThan(BigInt(0));
  });

  it("decodes a FairDraw, with fields at the offsets the filters use, and the full account fits 8,857 bytes", async () => {
    const raw = rawFairDraw({ winners: [2, 0], name: "x".repeat(32), criteria: "c".repeat(200), rearms: 2 });
    const full = encodeFairDraw({ ...rawFairDraw({ entrants: 200, winners: Array.from({ length: 20 }, (_, i) => i), removed: 50, name: "x".repeat(32), criteria: "c".repeat(200) }) });
    expect(full.length).toBe(FAIR_ACCOUNT_SPACE);
    expect(FAIR_ACCOUNT_SPACE).toBe(8_857);

    const data = encodeFairDraw(raw);
    expect(new PublicKey(data.subarray(8, 40)).equals(ORGANIZER)).toBe(true);
    expect(data.readBigUInt64LE(40)).toBe(DRAW_ID);
    expect(new PublicKey(data.subarray(80, 112)).equals(mint)).toBe(true);
    expect(data[145]).toBe(2); // Revealed
    // rearms (u16) at 339, right after `random`; the name's length prefix follows at 341.
    expect(data.readUInt16LE(FAIR_REARMS_OFFSET)).toBe(2);
    expect(data[FAIR_REARMS_OFFSET - 1]).toBe(255 - 31); // the last byte of `random`
    expect(data.readUInt32LE(341)).toBe(32);

    const fake = {
      getAccountInfo: async (address: PublicKey) =>
        address.equals(ADDRESS) ? { owner: PROGRAM_ID, data } : { owner: SystemProgram.programId, data },
    } as unknown as Connection;
    const view = (await fetchFairDraw(fake, ADDRESS))!;
    expect(view).toMatchObject({
      address: ADDRESS.toBase58(),
      organizer: ORGANIZER.toBase58(),
      drawId: DRAW_ID,
      status: "revealed",
      amountPerWinner: BigInt(2_000_000),
      winnersWanted: 3,
      closesAt: 1_000,
      targetSlot: BigInt(100),
      hashSlotB: BigInt(108),
      rearms: 2,
      winners: [2, 0],
      paid: [true, false],
    });
    expect(view.entrants.map((e) => e.wallet)).toEqual(raw.entrants.map((e) => e.wallet.toBase58()));
    expect(view.entrants[1].via).toBe(1);
    expect(view.slotHashA[0]).toBe(32);
    expect(view.random[0]).toBe(255);
    // Not owned by the program, or not a FairDraw: null.
    expect(await fetchFairDraw(fake, Keypair.generate().publicKey)).toBeNull();
    const notFair = { getAccountInfo: async () => ({ owner: PROGRAM_ID, data: Buffer.alloc(100) }) } as unknown as Connection;
    expect(await fetchFairDraw(notFair, ADDRESS)).toBeNull();
    const missing = { getAccountInfo: async () => null } as unknown as Connection;
    expect(await fetchFairDraw(missing, ADDRESS)).toBeNull();
  });

  it("lists draws with getProgramAccounts filters and skips accounts it cannot decode", async () => {
    const calls: unknown[] = [];
    const a = Keypair.generate().publicKey;
    const fake = {
      getProgramAccounts: async (programId: PublicKey, config: unknown) => {
        calls.push({ programId: programId.toBase58(), config });
        return [
          { pubkey: a, account: { data: encodeFairDraw(rawFairDraw({ status: "open" })) } },
          { pubkey: Keypair.generate().publicKey, account: { data: Buffer.concat([Buffer.from(FAIR_DRAW_DISCRIMINATOR), Buffer.alloc(10)]) } },
        ];
      },
    } as unknown as Connection;
    const draws = await fetchFairDraws(fake, { organizer: ORGANIZER, mint, status: "open" });
    expect(draws.map((d) => [d.address, d.status])).toEqual([[a.toBase58(), "open"]]);
    expect(calls).toEqual([
      {
        programId: PROGRAM_ID.toBase58(),
        config: {
          commitment: "confirmed",
          filters: [
            { memcmp: { offset: 0, bytes: bs58.encode(FAIR_DRAW_DISCRIMINATOR) } },
            { memcmp: { offset: 8, bytes: ORGANIZER.toBase58() } },
            { memcmp: { offset: 80, bytes: mint.toBase58() } },
            { memcmp: { offset: 145, bytes: bs58.encode([0]) } },
          ],
        },
      },
    ]);
    expect(fairDrawFilters()).toHaveLength(1);
  });
});

describe("instruction builders", () => {
  const keys = (ix: { keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[] }) =>
    ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]);
  const relayer = keyOf(9);

  it("builds create_fair_draw with args in IDL order", async () => {
    const { ix, fairDraw, vault } = await buildCreateFairDrawIx(program, {
      organizer: ORGANIZER,
      drawId: DRAW_ID,
      name: "Study grants",
      criteria: "Students",
      amountPerWinner: BigInt(2) * USD,
      winnersWanted: 3,
      closesAt: 1_800_000_000,
      relayer,
      mint,
    });
    expect(fairDraw.equals(ADDRESS)).toBe(true);
    expect(vault.equals(VAULT)).toBe(true);
    expect([...ix.data.subarray(0, 8)]).toEqual(disc("create_fair_draw"));
    let o = 8;
    expect(ix.data.readBigUInt64LE(o)).toBe(DRAW_ID);
    o += 8;
    expect(ix.data.readUInt32LE(o)).toBe(12);
    expect(ix.data.subarray(o + 4, o + 16).toString()).toBe("Study grants");
    o += 16;
    expect(ix.data.readUInt32LE(o)).toBe(8);
    o += 12;
    expect(ix.data.readBigUInt64LE(o)).toBe(BigInt(2_000_000));
    expect(ix.data[o + 8]).toBe(3);
    expect(ix.data.readBigInt64LE(o + 9)).toBe(BigInt(1_800_000_000));
    expect(new PublicKey(ix.data.subarray(o + 17, o + 49)).equals(relayer)).toBe(true);
    expect(ix.data.length).toBe(o + 49);
    expect(keys(ix)).toEqual([
      [ORGANIZER.toBase58(), true, true],
      [ADDRESS.toBase58(), false, true],
      [mint.toBase58(), false, false],
      [VAULT.toBase58(), false, true],
      [TOKEN_PROGRAM_ID.toBase58(), false, false],
      [ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), false, false],
      [SystemProgram.programId.toBase58(), false, false],
    ]);
  });

  it("builds fund, enter and remove_entrant", async () => {
    const funder = Keypair.generate().publicKey;
    const fund = await buildFundFairDrawIx(program, { funder, draw: draw(), amount: BigInt(6) * USD });
    expect([...fund.data.subarray(0, 8)]).toEqual(disc("fund_fair_draw"));
    expect(fund.data.readBigUInt64LE(8)).toBe(BigInt(6_000_000));
    expect(keys(fund)).toEqual([
      [funder.toBase58(), true, false],
      [ADDRESS.toBase58(), false, false],
      [mint.toBase58(), false, false],
      [VAULT.toBase58(), false, true],
      [getAssociatedTokenAddressSync(mint, funder).toBase58(), false, true],
      [TOKEN_PROGRAM_ID.toBase58(), false, false],
    ]);

    // A Google user: the relayer signs as the entrant's stand-in and co-signs (both positions).
    const applicant = Keypair.generate().publicKey;
    const enter = await buildEnterFairDrawIx(program, { signer: relayer, draw: draw(), entrant: applicant });
    expect([...enter.data.subarray(0, 8)]).toEqual(disc("enter_fair_draw"));
    expect(new PublicKey(enter.data.subarray(8)).equals(applicant)).toBe(true);
    expect(keys(enter)).toEqual([
      [relayer.toBase58(), true, false],
      [relayer.toBase58(), true, false],
      [ADDRESS.toBase58(), false, true],
    ]);
    // A wallet: it signs for itself, and the draw's relayer co-signs.
    const self = await buildEnterFairDrawIx(program, { signer: applicant, draw: draw(), entrant: applicant });
    expect(keys(self)).toEqual([
      [applicant.toBase58(), true, false],
      [relayer.toBase58(), true, false],
      [ADDRESS.toBase58(), false, true],
    ]);

    const hash = reasonHash("Not a student");
    expect(Buffer.from(hash).toString("hex")).toBe(createHash("sha256").update("Not a student").digest("hex"));
    const remove = await buildRemoveEntrantIx(program, { organizer: ORGANIZER, draw: draw(), entrant: applicant, reasonHash: hash });
    expect([...remove.data.subarray(0, 8)]).toEqual(disc("remove_entrant"));
    expect([...remove.data.subarray(40)]).toEqual([...hash]);
    expect(keys(remove)).toEqual([
      [ORGANIZER.toBase58(), true, false],
      [ADDRESS.toBase58(), false, true],
    ]);
    await expect(
      buildRemoveEntrantIx(program, { organizer: ORGANIZER, draw: draw(), entrant: applicant, reasonHash: new Uint8Array(5) }),
    ).rejects.toThrow(/32 bytes/);
  });

  it("checks a co-signed wallet entry before the wallet signs it", async () => {
    const relayerKey = Keypair.generate();
    const wallet = Keypair.generate();
    const other = Keypair.generate();
    const d = draw({ relayer: relayerKey.publicKey.toBase58() });
    const blockhash = new PublicKey(new Uint8Array(32).fill(7)).toBase58();
    const expected = { draw: d, entrant: wallet.publicKey };
    /** A wallet entry as the page receives it: serialized without the wallet's own signature. */
    const build = async (p: { entrant?: Keypair; drawRelayer?: string; feePayer?: PublicKey; signers?: Keypair[]; extra?: boolean } = {}) => {
      const entrant = (p.entrant ?? wallet).publicKey;
      const ix = await buildEnterFairDrawIx(program, { signer: entrant, draw: { ...d, relayer: p.drawRelayer ?? d.relayer }, entrant });
      const tx = new Transaction({ feePayer: p.feePayer ?? wallet.publicKey, blockhash, lastValidBlockHeight: 1 }).add(ix);
      if (p.extra) tx.add(SystemProgram.transfer({ fromPubkey: wallet.publicKey, toPubkey: other.publicKey, lamports: 1 }));
      const signers = p.signers ?? [relayerKey];
      if (signers.length > 0) tx.partialSign(...signers);
      return Transaction.from(tx.serialize({ requireAllSignatures: false }));
    };

    const good = await build();
    expect(entryTxProblem(good, expected)).toBeNull();
    // The wallet's signature completes it.
    good.partialSign(wallet);
    expect(good.verifySignatures()).toBe(true);

    expect(entryTxProblem(await build({ extra: true }), expected)).toMatch(/exactly one instruction/);
    expect(entryTxProblem(await build({ entrant: other }), expected)).toMatch(/another wallet/);
    expect(entryTxProblem(await build({ feePayer: other.publicKey }), expected)).toMatch(/fee payer/);
    // A relayer that pays the fee would be writable: refused too.
    expect(entryTxProblem(await build({ feePayer: relayerKey.publicKey }), expected)).toMatch(/wrong co-signer/);
    expect(entryTxProblem(await build({ signers: [] }), expected)).toMatch(/co-signature is missing/);
    expect(entryTxProblem(await build({ drawRelayer: other.publicKey.toBase58(), signers: [other] }), expected)).toMatch(/wrong co-signer/);
    expect(entryTxProblem(await build(), { ...expected, draw: { ...d, address: other.publicKey.toBase58() } })).toMatch(/another grant draw/);
    expect(entryTxProblem(await build(), { ...expected, programId: other.publicKey })).toMatch(/another program/);
    // A co-signature over a different message (here, another blockhash) does not count.
    const moved = await build();
    moved.recentBlockhash = new PublicKey(new Uint8Array(32).fill(8)).toBase58();
    expect(entryTxProblem(moved, expected)).toMatch(/co-signature is invalid/);
    // Any other instruction is not an application.
    const remove = await buildRemoveEntrantIx(program, { organizer: wallet.publicKey, draw: d, entrant: other.publicKey, reasonHash: reasonHash("x") });
    const notEntry = new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight: 1 }).add(remove);
    expect(entryTxProblem(notEntry, expected)).toMatch(/not an application/);
  });

  it("builds the permissionless commit, reveal and rearm (no signer at all)", async () => {
    const commit = await buildCommitFairDrawIx(program, { draw: draw() });
    expect([...commit.data]).toEqual(disc("commit_fair_draw"));
    expect(keys(commit)).toEqual([
      [ADDRESS.toBase58(), false, true],
      [VAULT.toBase58(), false, false],
    ]);
    for (const [build, name] of [
      [buildRevealFairDrawIx, "reveal_fair_draw"],
      [buildRearmFairDrawIx, "rearm_fair_draw"],
    ] as const) {
      const ix = await build(program, { draw: draw() });
      expect([...ix.data]).toEqual(disc(name));
      expect(keys(ix)).toEqual([
        [ADDRESS.toBase58(), false, true],
        [SYSVAR_SLOT_HASHES_PUBKEY.toBase58(), false, false],
      ]);
    }
  });

  it("pays recipient i into the recipient's own token account, and closes into the organizer's", async () => {
    const payer = Keypair.generate().publicKey;
    const revealed = draw({ status: "revealed", winners: [4, 1], paid: [false, false] });
    const winner = new PublicKey(revealed.entrants[1].wallet);
    const pay = await buildPayFairWinnerIx(program, { payer, draw: revealed, winnerIndex: 1 });
    expect([...pay.data.subarray(0, 8)]).toEqual(disc("pay_fair_winner"));
    expect(pay.data[8]).toBe(1);
    expect(keys(pay)).toEqual([
      [payer.toBase58(), true, true],
      [ADDRESS.toBase58(), false, true],
      [mint.toBase58(), false, false],
      [VAULT.toBase58(), false, true],
      [winner.toBase58(), false, false],
      [getAssociatedTokenAddressSync(mint, winner, true).toBase58(), false, true],
      [TOKEN_PROGRAM_ID.toBase58(), false, false],
      [ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), false, false],
      [SystemProgram.programId.toBase58(), false, false],
    ]);
    await expect(buildPayFairWinnerIx(program, { payer, draw: revealed, winnerIndex: 2 })).rejects.toThrow(/No recipient/);

    const close = await buildCloseFairDrawIx(program, { organizer: ORGANIZER, draw: draw() });
    expect([...close.data]).toEqual(disc("close_fair_draw"));
    expect(keys(close)[4]).toEqual([getAssociatedTokenAddressSync(mint, ORGANIZER).toBase58(), false, true]);
    expect(keys(close)[0]).toEqual([ORGANIZER.toBase58(), true, true]);
  });
});

describe("status helpers", () => {
  it("decides the crank's next step: any Open draw past its deadline with applicants is locked, funded or not", () => {
    const slot = BigInt(1_000);
    expect(nextFairStep(draw(), 999, slot)).toEqual({ kind: "none", wait: "accepting" });
    expect(nextFairStep(draw(), 1_000, slot)).toEqual({ kind: "commit" });
    expect(nextFairStep(draw({ entrants: [] }), 1_000, slot)).toEqual({ kind: "none", wait: "no_applicants" });
    expect(nextFairStep(draw({ amountPerWinner: BigInt(0) }), 1_000, slot)).toEqual({ kind: "commit" });

    const committed = draw({ status: "committed", targetSlot: BigInt(100) });
    expect(nextFairStep(committed, 0, BigInt(108))).toEqual({ kind: "none", wait: "waiting_for_blocks" });
    expect(nextFairStep(committed, 0, BigInt(109))).toEqual({ kind: "reveal" });
    expect(nextFairStep(committed, 0, BigInt(612))).toEqual({ kind: "reveal" });
    expect(nextFairStep(committed, 0, BigInt(613))).toEqual({ kind: "rearm" });

    const revealed = draw({ status: "revealed", winners: [3, 0, 4], paid: [true, false, false] });
    expect(nextFairStep(revealed, 0, slot)).toEqual({ kind: "pay", winnerIndexes: [1, 2] });
    expect(nextFairStep({ ...revealed, paid: [true, true, true] }, 0, slot)).toEqual({ kind: "none", wait: "complete" });
    expect(nextFairStep({ ...revealed, amountPerWinner: BigInt(0) }, 0, slot)).toEqual({ kind: "none", wait: "complete" });
    expect(nextFairStep(draw({ status: "closed" }), 0, slot)).toEqual({ kind: "none", wait: "closed" });
  });

  it("names the stage and the recipients", () => {
    expect(fairStage(draw(), 999)).toBe("accepting");
    expect(fairStage(draw(), 1_000)).toBe("ready_to_lock");
    expect(fairStage(draw({ entrants: [] }), 1_000)).toBe("no_applicants");
    expect(fairStage(draw({ status: "committed" }), 0)).toBe("picking");
    const revealed = draw({ status: "revealed", winners: [3, 0], paid: [true, false] });
    expect(fairStage(revealed, 0)).toBe("paying");
    expect(fairStage({ ...revealed, paid: [true, true] }, 0)).toBe("complete");
    expect(fairStage(draw({ status: "closed" }), 0)).toBe("closed");
    expect(fairRecipients(revealed)).toEqual([
      { index: 0, entrant: 3, wallet: keyOf(4).toBase58(), via: 0, paid: true },
      { index: 1, entrant: 0, wallet: keyOf(1).toBase58(), via: 1, paid: false },
    ]);
    expect(unpaidWinnerIndexes(revealed)).toEqual([1]);
    expect(unpaidWinnerIndexes(draw())).toEqual([]);
    expect(fairTitle(draw({ name: " ‮Study​ grants " }))).toBe("Study grants");
    expect(fairTitle(draw({ name: "" }))).toBe("Grant draw");
  });

  it("computes what paying every recipient costs (pre-lock text only)", () => {
    expect(requiredFunding(draw())).toBe(BigInt(6) * USD); // min(3 grants, 5 applicants) x $2
    expect(requiredFunding(draw({ entrants: draw().entrants.slice(0, 2) }))).toBe(BigInt(4) * USD);
    expect(fundingShortfall(draw(), BigInt(5) * USD)).toBe(USD);
    expect(fundingShortfall(draw(), BigInt(9) * USD)).toBe(BigInt(0));
  });

  it("offers at the lock only the grants the vault can pay, like the program's lock_winners", () => {
    // 3 grants of $50: fully funded, over-funded, short, and empty (the program's own unit test cases).
    const grants = { amountPerWinner: BigInt(50), winnersWanted: 3 };
    expect([150, 10_000, 149, 100, 50, 49, 0].map((v) => lockWinners(grants, BigInt(v)))).toEqual([3, 3, 2, 2, 1, 0, 0]);
    // A balance worth more than 255 grants does not wrap around.
    const many = { amountPerWinner: BigInt(1), winnersWanted: 20 };
    expect(lockWinners(many, BigInt("18446744073709551615"))).toBe(20);
    expect(lockWinners(many, BigInt(256))).toBe(20);
    expect(lockWinners(many, BigInt(7))).toBe(7);
    // An allocation needs no money.
    expect(lockWinners({ amountPerWinner: BigInt(0), winnersWanted: 4 }, BigInt(0))).toBe(4);
  });

  it("knows when the organizer may close, including the 30-day payout grace", () => {
    expect(FAIR_PAYOUT_GRACE_SECS).toBe(30 * 24 * 3_600);
    // Open: only with nobody on the list, at or after the deadline.
    expect(fairCloseState(draw({ entrants: [] }), 999)).toMatchObject({ allowed: false, reason: "accepting" });
    expect(fairCloseState(draw({ entrants: [] }), 1_000)).toMatchObject({ allowed: true, reason: "no_applicants" });
    expect(fairCloseState(draw(), 999)).toMatchObject({ allowed: false, reason: "accepting" });
    expect(fairCloseState(draw(), 5_000)).toMatchObject({ allowed: false, reason: "pending_lock" });
    expect(fairCloseState(draw({ status: "committed" }), 5_000)).toMatchObject({ allowed: false, reason: "picking" });
    // Revealed: all paid, nothing to pay, or 30 days after the pick with some unpaid.
    const revealed = draw({ status: "revealed", revealedAt: 2_000, winners: [3, 0, 4], paid: [true, false, false] });
    const graceEndsAt = 2_000 + FAIR_PAYOUT_GRACE_SECS;
    expect(fairCloseState(revealed, graceEndsAt - 1)).toEqual({ allowed: false, reason: "unpaid", unpaid: 2, graceEndsAt });
    expect(fairCloseState(revealed, graceEndsAt)).toEqual({ allowed: true, reason: "grace_passed", unpaid: 2, graceEndsAt });
    expect(fairCloseState({ ...revealed, paid: [true, true, true] }, 2_001)).toMatchObject({ allowed: true, reason: "all_paid" });
    expect(fairCloseState({ ...revealed, amountPerWinner: BigInt(0), paid: [false, false, false] }, 2_001)).toMatchObject({
      allowed: true,
      reason: "nothing_to_pay",
    });
    // The lock offered no grants, so nobody was picked: close at once.
    const nobodyPicked: FairDrawView = { ...revealed, winnersWanted: 0, winners: [], paid: [] };
    expect(fairCloseState(nobodyPicked, 2_001)).toMatchObject({ allowed: true, reason: "nothing_to_pay" });
    expect(fairCloseState(draw({ status: "closed" }), 0)).toMatchObject({ allowed: true, reason: "sweep" });
  });

  it("explains why someone can't apply, in the program's order", () => {
    const me = Keypair.generate().publicKey.toBase58();
    expect(entryProblem(draw(), me, 999)).toBeNull();
    // The draw's relayer must co-sign: only draws co-signed by this app's key can be served.
    expect(entryProblem(draw(), me, 999, keyOf(9).toBase58())).toBeNull();
    expect(entryProblem(draw(), me, 999, keyOf(8).toBase58())?.code).toBe("FOREIGN_RELAYER");
    expect(entryProblem(draw(), me, 999, null)?.code).toBe("FOREIGN_RELAYER");
    expect(entryProblem(draw(), ADDRESS.toBase58(), 999)?.code).toBe("Unauthorized");
    expect(entryProblem(draw({ status: "committed" }), me, 0)?.code).toBe("FairNotOpen");
    expect(entryProblem(draw(), me, 1_000)?.code).toBe("FairClosedForEntries");
    expect(entryProblem(draw(), keyOf(2).toBase58(), 999)?.code).toBe("AlreadyEntered");
    expect(entryProblem(draw({ removed: [me] }), me, 999)?.code).toBe("RemovedByOrganizer");
    const full = draw({ entrants: Array.from({ length: 200 }, () => ({ wallet: Keypair.generate().publicKey.toBase58(), via: 0 })) });
    expect(entryProblem(full, me, 999)?.code).toBe("FairFull");
  });

  it("checks names and criteria like the program", () => {
    expect(checkFairName("  Study grants ")).toEqual({ ok: true, value: "Study grants", bytes: 12 });
    expect(checkFairName("   ").ok).toBe(false);
    expect(checkFairName("x".repeat(33)).ok).toBe(false);
    expect(checkCriteria("")).toEqual({ ok: true, value: "", bytes: 0 });
    expect(checkCriteria("é".repeat(100)).ok).toBe(true);
    expect(checkCriteria("é".repeat(101)).ok).toBe(false);
  });

  it("parses draw addresses and round-trips JSON", () => {
    expect(parseFairDrawAddress(ADDRESS.toBase58())?.equals(ADDRESS)).toBe(true);
    for (const bad of ["", "abc", "0OIl", 7, null, `${ADDRESS.toBase58()}x`]) expect(parseFairDrawAddress(bad)).toBeNull();
    const revealed = draw({ status: "revealed", winners: [1], paid: [true], random: new Uint8Array(32).fill(7), targetSlot: BigInt(5) });
    const json = JSON.parse(JSON.stringify(fairDrawToJson(revealed)));
    expect(json.amountPerWinner).toBe("2000000");
    expect(json.random).toBe("07".repeat(32));
    expect(fairDrawFromJson(json)).toEqual(revealed);
  });
});
