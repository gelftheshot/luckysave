import { createHash } from "node:crypto";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SYSVAR_SLOT_HASHES_PUBKEY, VersionedMessage } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import {
  attackMessage,
  CENT,
  decodeSimulation,
  DUE_MARGIN_SECS,
  errorNameForCode,
  inspectorUrl,
  planAttack,
  ruleFor,
  swapAccount,
  tokenAccountsToCheck,
  tokenAmountOf,
  withRetry,
  type AttackId,
  type ReadyPlan,
  type World,
} from "./cheat";
import { findDrawRecordPda, findPoolPda, findReceiptPda, findVaultAta } from "./pda";
import { getProgram, PROGRAM_ID, type PoolView, type SaverView } from "./program";

// No network access: the connection is only needed to construct the provider.
const program = getProgram(new Connection("http://127.0.0.1:8899"));
const mint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const USDC = BigInt(1_000_000);
const NOW = 1_800_000_000;
const disc = (name: string) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
const ataOf = (owner: string | PublicKey) => getAssociatedTokenAddressSync(mint, new PublicKey(owner), true).toBase58();
const key = () => Keypair.generate().publicKey.toBase58();

function circle(poolId: bigint, overrides: Partial<PoolView> = {}): PoolView {
  const address = findPoolPda(PROGRAM_ID, poolId);
  return {
    address: address.toBase58(),
    poolId,
    authority: key(),
    relayer: key(),
    mint: mint.toBase58(),
    vault: findVaultAta(address, mint).toBase58(),
    totalPrincipal: BigInt(0),
    prizePot: BigInt(5) * USDC,
    drawIntervalSecs: 600,
    nextDrawAt: NOW + 300,
    status: "open",
    targetSlot: BigInt(0),
    snapshotTotal: BigInt(0),
    round: 3,
    lastWinner: PublicKey.default.toBase58(),
    lastPrize: BigInt(0),
    creator: key(),
    name: "LuckySave Global",
    savers: [],
    ...overrides,
  };
}

function saver(balance: bigint, managed = false): SaverView {
  return { owner: key(), balance, totalWon: BigInt(0), fresh: BigInt(0), managed };
}

/** A world where the given token accounts exist (vault amounts as given, others empty). */
function world(circles: PoolView[], accounts: [string, bigint][] = []): World {
  return { featured: circles[0], circles, tokenAmounts: new Map(accounts), blockhash: PublicKey.default.toBase58(), nowSecs: NOW };
}

function ready(id: AttackId, w: World, keys?: Parameters<typeof planAttack>[2]): ReadyPlan {
  const plan = planAttack(id, w, keys);
  if (!plan.ok) throw new Error(`expected a ready plan, got: ${plan.reason}`);
  return plan;
}

const keysOf = (ix: { keys: { pubkey: PublicKey }[] }) => ix.keys.map((k) => k.pubkey.toBase58());
const amountArg = (data: Buffer) => data.readBigUInt64LE(8);

describe("decodeSimulation", () => {
  it("reads a program error from the Anchor log line", () => {
    const v = decodeSimulation({
      err: { InstructionError: [0, { Custom: 6012 }] },
      logs: [
        "Program 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ invoke [1]",
        "Program log: Instruction: Deposit",
        "Program log: AnchorError thrown in programs/luckysave/src/instructions/deposit.rs:45. Error Code: AmountTooSmall. Error Number: 6012. Error Message: Amount too small: the minimum deposit is 1 USDC, and other amounts must be above zero.",
        "Program 2hEwwLbWGhGA2aGu2MDrrZ5X3joQsdPHKrnC5SAJVAbJ failed: custom program error: 0x177c",
      ],
    });
    expect(v).toMatchObject({ outcome: "refused", errorName: "AmountTooSmall", errorCode: 6012, account: null });
    expect(v.detail).toMatch(/^Amount too small/);
    expect(v.logs).toHaveLength(4);
  });

  it("names the account an account check failed on", () => {
    const v = decodeSimulation({
      err: { InstructionError: [0, { Custom: 2015 }] },
      logs: [
        "Program log: AnchorError caused by account: owner_token_account. Error Code: ConstraintTokenOwner. Error Number: 2015. Error Message: A token owner constraint was violated.",
      ],
    });
    expect(v).toMatchObject({
      outcome: "refused",
      errorName: "ConstraintTokenOwner",
      errorCode: 2015,
      account: "owner_token_account",
      detail: "A token owner constraint was violated",
    });
  });

  it("falls back to the error code when the logs say nothing", () => {
    expect(decodeSimulation({ err: { InstructionError: [0, { Custom: 6011 }] }, logs: null })).toMatchObject({
      outcome: "refused",
      errorName: "UnallocatedFundsMissing",
      errorCode: 6011,
    });
    expect(decodeSimulation({ err: { InstructionError: [0, { Custom: 2012 }] }, logs: [] }).errorName).toBe("ConstraintAddress");
  });

  it("tells a program refusal from an accepted or stopped transaction", () => {
    expect(decodeSimulation({ err: null, logs: ["Program log: ok"] }).outcome).toBe("allowed");
    const fee = decodeSimulation({ err: "AccountNotFound", logs: [] });
    expect(fee).toMatchObject({ outcome: "failed", errorName: null, detail: '"AccountNotFound"' });
    // A token program error (small code) is not LuckySave's refusal.
    expect(decodeSimulation({ err: { InstructionError: [0, { Custom: 1 }] }, logs: [] }).outcome).toBe("failed");
  });

  it("maps codes to names and names to plain rules", () => {
    expect(errorNameForCode(6002)).toBe("DrawNotReady");
    expect(errorNameForCode(6008)).toBe("InsufficientBalance");
    expect(errorNameForCode(2015)).toBe("ConstraintTokenOwner");
    expect(errorNameForCode(9999)).toBeNull();
    expect(ruleFor("AmountTooSmall")).toMatch(/at least \$1/);
    expect(ruleFor(null)).toBe("The program refused this transaction.");
  });
});

describe("planAttack", () => {
  it("dust: a saver with a USDC account deposits one cent", async () => {
    const rich = saver(BigInt(9) * USDC);
    const noAccount = saver(BigInt(20) * USDC);
    const c = circle(BigInt(7), { savers: [noAccount, rich], totalPrincipal: BigInt(29) * USDC });
    const plan = ready("dust", world([c], [[ataOf(rich.owner), BigInt(0)]]));
    expect(plan.expect).toBe("AmountTooSmall");
    expect(plan.payer.toBase58()).toBe(c.relayer);
    const ix = await plan.build(program);
    expect(Buffer.from(ix.data.subarray(0, 8))).toEqual(disc("deposit"));
    expect(amountArg(ix.data)).toBe(CENT);
    expect(ix.keys[0]).toMatchObject({ isSigner: true });
    expect(ix.keys[0].pubkey.toBase58()).toBe(rich.owner);
    expect(keysOf(ix)).toContain(ataOf(rich.owner));
  });

  it("dust: without savers, a wallet that holds test dollars tries it", async () => {
    const c = circle(BigInt(7));
    const plan = ready("dust", world([c], [[ataOf(c.authority), USDC]]));
    expect((await plan.build(program)).keys[0].pubkey.toBase58()).toBe(c.authority);
    expect(plan.scenario).toMatch(/holds test dollars/);
  });

  it("redirect: the relayer withdraws a Google saver's balance into its own account", async () => {
    const google = saver(BigInt(5) * USDC, true);
    const c = circle(BigInt(7), { savers: [saver(BigInt(50) * USDC), google] });
    const plan = ready("redirect", world([c], [[ataOf(c.relayer), BigInt(0)]]));
    expect(plan.expect).toBe("ConstraintTokenOwner");
    const ix = await plan.build(program);
    expect(Buffer.from(ix.data.subarray(0, 8))).toEqual(disc("withdraw"));
    expect(amountArg(ix.data)).toBe(google.balance);
    const k = keysOf(ix);
    expect(k[0]).toBe(c.relayer); // authority_signer
    expect(k[1]).toBe(google.owner); // saver_owner
    expect(k[5]).toBe(ataOf(c.relayer)); // owner_token_account: not the saver's
    expect(k).not.toContain(ataOf(google.owner));
    expect(plan.scenario).toMatch(/into its own account/);
  });

  it("redirect: with no Google saver, it targets a made-up one and says so", async () => {
    const madeUp = Keypair.generate().publicKey;
    const c = circle(BigInt(7));
    const plan = ready("redirect", world([c], [[ataOf(c.authority), BigInt(0)]]), { fresh: () => madeUp });
    const k = keysOf(await plan.build(program));
    expect(k[1]).toBe(madeUp.toBase58());
    // The relayer has no USDC account here, so the next candidate is used.
    expect(k[5]).toBe(ataOf(c.authority));
    expect(plan.scenario).toMatch(/made-up Google saver/);
  });

  it("overdraw: a saver asks for everything in the vault", async () => {
    const mine = saver(BigInt(5) * USDC);
    const c = circle(BigInt(7), { savers: [mine, saver(BigInt(10) * USDC)] });
    const vault = BigInt(20) * USDC;
    const plan = ready("overdraw", world([c], [[ataOf(mine.owner), BigInt(0)], [c.vault, vault]]));
    expect(plan.expect).toBe("InsufficientBalance");
    const ix = await plan.build(program);
    expect(amountArg(ix.data)).toBe(vault);
    expect(keysOf(ix).slice(0, 2)).toEqual([mine.owner, mine.owner]);
    expect(plan.scenario).toMatch(/everything in the circle's vault/);
  });

  it("overdraw: a Google saver without a USDC account goes through the relayer", async () => {
    const google = saver(BigInt(5) * USDC, true);
    const c = circle(BigInt(7), { savers: [google] });
    const plan = ready("overdraw", world([c], [[c.vault, google.balance]]));
    const ix = await plan.build(program);
    expect(amountArg(ix.data)).toBe(google.balance + USDC);
    expect(keysOf(ix).slice(0, 2)).toEqual([c.relayer, google.owner]);
  });

  it("overdraw: uses another circle's saver when the featured one has none", async () => {
    const featured = circle(BigInt(7));
    const other = saver(BigInt(3) * USDC);
    const builders = circle(BigInt(8), { name: "Dev3pack Builders", savers: [other] });
    const plan = ready("overdraw", world([featured, builders], [[ataOf(other.owner), BigInt(0)]]));
    expect(plan.circle.address).toBe(builders.address);
    expect(plan.payer.toBase58()).toBe(featured.relayer);
    expect(plan.scenario).toMatch(/in Dev3pack Builders/);
  });

  it("overdraw: with nobody saving, a wallet with no savings tries (SaverNotFound)", async () => {
    const c = circle(BigInt(7));
    const plan = ready("overdraw", world([c], [[c.vault, BigInt(5) * USDC]]));
    expect(plan.expect).toBe("SaverNotFound");
    const ix = await plan.build(program);
    expect(amountArg(ix.data)).toBe(BigInt(5) * USDC);
    expect(keysOf(ix).slice(0, 2)).toEqual([c.authority, c.authority]);
  });

  it("moves deposit, withdraw and credit attacks to an open circle while the featured one is drawing", async () => {
    const google = saver(BigInt(2) * USDC, true);
    const featured = circle(BigInt(7), { status: "drawing", savers: [google] });
    const other = saver(BigInt(4) * USDC);
    const builders = circle(BigInt(8), { name: "Dev3pack Builders", relayer: featured.relayer, savers: [other] });
    const w = world([featured, builders], [[ataOf(other.owner), BigInt(0)]]);
    for (const id of ["dust", "overdraw", "credit"] as const) {
      const plan = ready(id, w);
      expect(plan.circle.address).toBe(builders.address);
      expect(plan.scenario).toMatch(/A draw is running in LuckySave Global right now, so this uses another circle/);
      expect(keysOf(await plan.build(program))).toContain(builders.address);
    }
    // The account checks of these two come before the draw-status check, so they stay on the featured circle.
    expect(ready("redirect", w).circle.address).toBe(featured.address);
    expect(ready("randomness", w).circle.address).toBe(featured.address);
    // A credit needs the featured circle's own (funded) server key: another relayer's circle is not used.
    const foreign = circle(BigInt(9), { savers: [other] });
    expect(ready("credit", world([featured, foreign])).circle.address).toBe(featured.address);
  });

  it("early: start_draw on a circle whose draw is not due yet", async () => {
    const c = circle(BigInt(7), { nextDrawAt: NOW + 300 });
    const plan = ready("early", world([c]));
    expect(plan.expect).toBe("DrawNotReady");
    expect(plan.scenario).toMatch(/next draw is in 5m 00s/);
    const ix = await plan.build(program);
    expect(Buffer.from(ix.data)).toEqual(disc("start_draw"));
    expect(keysOf(ix)).toEqual([c.address]);
  });

  it("early: moves to another circle when the featured draw is due, and gives up honestly when all are", () => {
    const due = circle(BigInt(7), { nextDrawAt: NOW - 100 });
    const almost = circle(BigInt(8), { nextDrawAt: NOW + DUE_MARGIN_SECS });
    const drawing = circle(BigInt(9), { nextDrawAt: NOW + 900, status: "drawing" });
    const later = circle(BigInt(10), { name: "Weekly", nextDrawAt: NOW + 3_600 });
    const plan = ready("early", world([due, almost, drawing, later]));
    expect(plan.circle.address).toBe(later.address);
    expect(plan.scenario).toMatch(/uses another circle/);
    const none = planAttack("early", world([due, almost, drawing]));
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.reason).toMatch(/due right now/);
  });

  it("randomness: the draw gets the attacker's account instead of SlotHashes", async () => {
    const fake = Keypair.generate().publicKey;
    const c = circle(BigInt(7), { round: 3 });
    const plan = ready("randomness", world([c]), { fresh: () => fake });
    expect(plan.expect).toBe("ConstraintAddress");
    const k = keysOf(await plan.build(program));
    expect(k).toContain(fake.toBase58());
    expect(k).not.toContain(SYSVAR_SLOT_HASHES_PUBKEY.toBase58());
    expect(k).toContain(findDrawRecordPda(PROGRAM_ID, new PublicKey(c.address), 4).toBase58());
  });

  it("credit: the relayer credits $1,000 more than the vault holds unallocated", async () => {
    const owner = Keypair.generate().publicKey;
    const paymentId = new Uint8Array(32).fill(7);
    const c = circle(BigInt(7), { totalPrincipal: BigInt(10) * USDC, prizePot: BigInt(5) * USDC });
    const exact = ready("credit", world([c], [[c.vault, BigInt(15) * USDC]]), { fresh: () => owner, paymentId: () => paymentId });
    expect(exact.expect).toBe("UnallocatedFundsMissing");
    const ix = await exact.build(program);
    expect(Buffer.from(ix.data.subarray(0, 8))).toEqual(disc("credit_deposit"));
    expect(new PublicKey(ix.data.subarray(8, 40)).equals(owner)).toBe(true);
    expect(ix.data.readBigUInt64LE(40)).toBe(BigInt(1_000) * USDC);
    expect(keysOf(ix)).toContain(findReceiptPda(PROGRAM_ID, new PublicKey(c.address), paymentId).toBase58());
    // Unallocated money (here $2.50) is rounded up to whole dollars before the $1,000 is added.
    const extra = ready("credit", world([c], [[c.vault, BigInt(17_500_000)]]), { fresh: () => owner, paymentId: () => paymentId });
    expect((await extra.build(program)).data.readBigUInt64LE(40)).toBe(BigInt(1_003) * USDC);
  });
});

describe("transactions", () => {
  it("compiles one instruction with the funded payer first, and links Explorer's inspector to it", async () => {
    const c = circle(BigInt(7));
    const plan = ready("early", world([c]));
    const message = attackMessage(await plan.build(program), plan.payer, PublicKey.default.toBase58());
    expect(message.accountKeys[0].toBase58()).toBe(c.relayer);
    expect(message.instructions).toHaveLength(1);
    const url = inspectorUrl(message);
    expect(url.startsWith("https://explorer.solana.com/tx/inspector?cluster=devnet&message=")).toBe(true);
    const encoded = new URL(url).searchParams.get("message")!;
    const decoded = VersionedMessage.deserialize(Uint8Array.from(Buffer.from(encoded, "base64")));
    expect(Buffer.from(decoded.serialize())).toEqual(Buffer.from(message.serialize()));
  });

  it("swapAccount replaces exactly one account and refuses a missing one", () => {
    const a = Keypair.generate().publicKey;
    const b = Keypair.generate().publicKey;
    const ix = { keys: [{ pubkey: a, isSigner: false, isWritable: true }], programId: PROGRAM_ID, data: Buffer.alloc(0) };
    expect(swapAccount(ix as never, a, b).keys[0]).toMatchObject({ pubkey: b, isWritable: true });
    expect(() => swapAccount(ix as never, a, b)).toThrow(/not in the instruction/);
  });

  it("reads a token account's amount and lists the accounts worth checking", () => {
    const data = new Uint8Array(165);
    new DataView(data.buffer).setBigUint64(64, BigInt(12_345_678), true);
    expect(tokenAmountOf(data)).toBe(BigInt(12_345_678));
    expect(tokenAmountOf(new Uint8Array(10))).toBeNull();
    const s = saver(USDC);
    const c = circle(BigInt(7), { savers: [s] });
    const keys = tokenAccountsToCheck([c, c]);
    expect(keys).toEqual(expect.arrayContaining([c.vault, ataOf(c.relayer), ataOf(c.authority), ataOf(s.owner)]));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("withRetry tries once more, then gives up", async () => {
    const flaky = vi.fn().mockRejectedValueOnce(new Error("429")).mockResolvedValueOnce("ok");
    await expect(withRetry(flaky, 0)).resolves.toBe("ok");
    const down = vi.fn().mockRejectedValue(new Error("503"));
    await expect(withRetry(down, 0)).rejects.toThrow("503");
    expect(down).toHaveBeenCalledTimes(2);
  });
});
