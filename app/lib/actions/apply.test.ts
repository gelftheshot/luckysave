import { createHash } from "node:crypto";
import { BN } from "@anchor-lang/core";
import type { ActionGetResponse, ActionPostResponse } from "@solana/actions";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { beforeEach, describe, expect, it } from "vitest";
import { entryTxProblem, findFairDrawPda, findFairVaultAta, MAX_FAIR_REMOVED } from "../fair";
import { getProgram, IDL, PROGRAM_ID } from "../program";
import { resetRemovedCache } from "../server/fair";
import { APPLY_ACTIONS_RULE, applyGet, applyPost, describeOffer, type ApplyDeps } from "./apply";

const ORIGIN = "https://luckysave.test";
const NOW = 1_800_000_000;
const MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const ORGANIZER = Keypair.generate().publicKey;
const DRAW = findFairDrawPda(ORGANIZER, BigInt(7));
const BLOCKHASH = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
/** A transaction POST response (ActionPostResponse is a union with the external-link kind). */
type TxPost = ActionPostResponse & { transaction: string };
const disc = (name: string) => [...createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)];
const program = getProgram(new Connection("http://127.0.0.1:8899"));
/** The app's relayer: it co-signs every entry. */
const RELAYER = Keypair.generate();

type Fixture = {
  status?: string;
  closesAt?: number;
  entrants?: PublicKey[];
  amount?: number;
  mint?: PublicKey;
  criteria?: string;
  relayer?: PublicKey;
  removed?: PublicKey[];
};

function encodeDraw(f: Fixture = {}): Buffer {
  const coder = program.coder.accounts as unknown as {
    accountLayouts: Map<string, { layout: { encode(src: unknown, b: Buffer): number } }>;
    accountDiscriminator(name: string): Buffer;
  };
  const zero32 = Array.from({ length: 32 }, () => 0);
  const value = {
    organizer: ORGANIZER,
    drawId: new BN(7),
    relayer: f.relayer ?? RELAYER.publicKey,
    mint: f.mint ?? MINT,
    vault: findFairVaultAta(DRAW, f.mint ?? MINT),
    bump: 255,
    status: { [f.status ?? "open"]: {} },
    amountPerWinner: new BN(f.amount ?? 2_000_000),
    winnersWanted: 3,
    closesAt: new BN(f.closesAt ?? NOW + 2 * 3_600 + 5 * 60),
    createdAt: new BN(NOW - 60),
    committedAt: new BN(0),
    revealedAt: new BN(0),
    listHash: zero32,
    targetSlot: new BN(0),
    hashSlotA: new BN(0),
    slotHashA: zero32,
    hashSlotB: new BN(0),
    slotHashB: zero32,
    random: zero32,
    rearms: 0,
    name: "Study grants",
    criteria: f.criteria ?? "Students in any accredited course",
    entrants: (f.entrants ?? [Keypair.generate().publicKey]).map((wallet) => ({ wallet, via: 0 })),
    winners: [],
    paid: [],
    removed: f.removed ?? [],
  };
  const buffer = Buffer.alloc(16_384);
  const length = coder.accountLayouts.get("fairDraw")!.layout.encode(value, buffer);
  return Buffer.concat([coder.accountDiscriminator("fairDraw"), buffer.subarray(0, length)]);
}

/** Logs of a remove_entrant transaction: the EntrantRemoved event, encoded like the program's emit!(). */
function removalLogs(entrant: PublicKey): string[] {
  const disc = (IDL.events ?? []).find((e) => e.name === "EntrantRemoved")!.discriminator;
  const data = Buffer.concat([Buffer.from(disc), DRAW.toBuffer(), entrant.toBuffer(), Buffer.alloc(32, 7), Buffer.from([4, 0])]);
  const pid = PROGRAM_ID.toBase58();
  return [`Program ${pid} invoke [1]`, "Program log: Instruction: RemoveEntrant", `Program data: ${data.toString("base64")}`, `Program ${pid} success`];
}

function deps(f: Fixture = {}, extra: Partial<ApplyDeps> & { lamports?: number; removedByEvents?: PublicKey[] } = {}): ApplyDeps {
  const data = encodeDraw(f);
  const removals = (extra.removedByEvents ?? []).map((w, i) => ({ signature: `removal-${i}`, logs: removalLogs(w) }));
  const connection = {
    getAccountInfo: async (address: PublicKey) => (address.equals(DRAW) ? { owner: PROGRAM_ID, data } : null),
    getBalance: async () => extra.lamports ?? LAMPORTS_PER_SOL,
    getLatestBlockhash: async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 99 }),
    getSignaturesForAddress: async () => removals.map((r) => ({ signature: r.signature, err: null })),
    getTransactions: async (sigs: string[]) => sigs.map((sig) => ({ meta: { logMessages: removals.find((r) => r.signature === sig)?.logs ?? [] } })),
  } as unknown as Connection;
  return { connection, mockMode: false, nowSecs: NOW, mint: MINT, relayer: RELAYER, ...extra };
}

beforeEach(() => resetRemovedCache());

const getReq = (draw = DRAW.toBase58()) => new Request(`${ORIGIN}/api/actions/apply?draw=${draw}`);
const postReq = (account: string, draw = DRAW.toBase58()) =>
  new Request(`${ORIGIN}/api/actions/apply?draw=${draw}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account }),
  });

describe("GET /api/actions/apply", () => {
  it("shows the grant, the criteria, N x $X, the applicants and the time left", async () => {
    const res = await applyGet(getReq(), deps({ entrants: [Keypair.generate().publicKey, Keypair.generate().publicKey] }));
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const action = (await res.json()) as ActionGetResponse;
    expect(action.title).toBe("Apply: Study grants");
    expect(action.icon).toBe(`${ORIGIN}/blinks/luckysave-join.png`);
    expect(action.description).toContain("3 grants of $2 · 2 applicants · applications close in 2h 05m.");
    expect(action.description).toContain("Who can apply: Students in any accredited course.");
    expect(action.description).toMatch(/locked before any random number exists/);
    expect(action.description).toMatch(/sponsor-funded test dollars/);
    expect(action.description).not.toMatch(/\bfree\b|guarantee|risk-free/i);
    expect(action.disabled).toBeUndefined();
    expect(action.links?.actions).toEqual([
      { type: "transaction", label: "Apply", href: `${ORIGIN}/api/actions/apply?draw=${DRAW.toBase58()}` },
    ]);
  });

  it("describes $0 allocations without money", async () => {
    expect(describeOffer({ amountPerWinner: BigInt(0), winnersWanted: 1 })).toBe("1 place (no money involved)");
    const action = (await (await applyGet(getReq(), deps({ amount: 0, criteria: "" }))).json()) as ActionGetResponse;
    expect(action.description).toContain("3 places (no money involved)");
    expect(action.description).toContain("the organizer published no criteria");
  });

  it("is disabled once applications close", async () => {
    const action = (await (await applyGet(getReq(), deps({ closesAt: NOW - 1 }))).json()) as ActionGetResponse;
    expect(action.disabled).toBe(true);
    expect(action.error?.message).toMatch(/closed at the deadline[^]*\/grants\//);
    const locked = (await (await applyGet(getReq(), deps({ status: "committed" }))).json()) as ActionGetResponse;
    expect(locked.description).toContain("list locked, picking recipients");
  });

  it("refuses broken links, unknown draws, other mints, other co-signers and demo mode", async () => {
    expect((await applyGet(getReq("nope"), deps())).status).toBe(400);
    expect((await applyGet(getReq(Keypair.generate().publicKey.toBase58()), deps())).status).toBe(404);
    const foreign = await applyGet(getReq(), deps({ mint: Keypair.generate().publicKey }));
    expect(((await foreign.json()) as { message: string }).message).toMatch(/doesn't use LuckySave's test dollars/);
    const otherRelayer = await applyGet(getReq(), deps({ relayer: Keypair.generate().publicKey }));
    expect(otherRelayer.status).toBe(400);
    expect(((await otherRelayer.json()) as { message: string }).message).toMatch(/co-signed by another server/);
    expect((await applyGet(getReq(), { ...deps(), mockMode: true })).status).toBe(400);
    // Without a relayer key, the card shows but nobody can apply through this site.
    const noKey = (await (await applyGet(getReq(), deps({}, { relayer: null }))).json()) as ActionGetResponse;
    expect(noKey.disabled).toBe(true);
    expect(noKey.error?.message).toMatch(/can't co-sign/);
  });

  it("maps /grants/<address> to the apply action", () => {
    expect(APPLY_ACTIONS_RULE).toEqual({ pathPattern: "/grants/*", apiPath: "/api/actions/apply?draw=*" });
  });
});

describe("POST /api/actions/apply", () => {
  it("returns one enter_fair_draw the server built and the relayer partially signed; the wallet signs and pays", async () => {
    const wallet = Keypair.generate();
    const asked: { account: string; draw: string }[] = [];
    const res = await applyPost(postReq(wallet.publicKey.toBase58()), deps({}, { mayCosign: (p) => (asked.push(p), { ok: true }) }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as TxPost;
    expect(body.type).toBe("transaction");
    const tx = Transaction.from(Buffer.from(body.transaction, "base64"));
    // Exactly one instruction: the program's enter_fair_draw for this wallet, on the server's own blockhash.
    expect(tx.instructions).toHaveLength(1);
    expect(tx.feePayer?.equals(wallet.publicKey)).toBe(true);
    expect(tx.recentBlockhash).toBe(BLOCKHASH);
    const ix = tx.instructions[0];
    expect(ix.programId.equals(PROGRAM_ID)).toBe(true);
    expect([...ix.data.subarray(0, 8)]).toEqual(disc("enter_fair_draw"));
    expect(new PublicKey(ix.data.subarray(8, 40)).equals(wallet.publicKey)).toBe(true); // entrant = the wallet itself
    expect(ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable])).toEqual([
      [wallet.publicKey.toBase58(), true, true], // signer and fee payer
      [RELAYER.publicKey.toBase58(), true, false], // the co-signer: read-only, pays nothing
      [DRAW.toBase58(), false, true],
    ]);
    // The relayer's signature is on it and valid; the wallet's is still missing.
    const byKey = new Map(tx.signatures.map((sig) => [sig.publicKey.toBase58(), sig.signature]));
    expect(byKey.get(RELAYER.publicKey.toBase58())).not.toBeNull();
    expect(byKey.get(wallet.publicKey.toBase58())).toBeNull();
    expect(tx.verifySignatures(false)).toBe(true);
    // It passes the page's own check, and the wallet's signature completes it.
    expect(entryTxProblem(tx, { draw: { address: DRAW.toBase58(), relayer: RELAYER.publicKey.toBase58() }, entrant: wallet.publicKey })).toBeNull();
    tx.partialSign(wallet);
    expect(tx.verifySignatures()).toBe(true);
    expect(asked).toEqual([{ account: wallet.publicKey.toBase58(), draw: DRAW.toBase58() }]);
    expect(body.message).toMatch(/Only this wallet can be entered[^]*co-signed/);
    expect(body.links?.next).toMatchObject({ type: "inline", action: { type: "completed", title: "You applied: Study grants" } });
  });

  it("co-signs only draws of the app's mint whose relayer is this server's key", async () => {
    const wallet = Keypair.generate().publicKey.toBase58();
    let asked = 0;
    const count = () => (asked++, { ok: true as const });
    const otherRelayer = await applyPost(postReq(wallet), deps({ relayer: Keypair.generate().publicKey }, { mayCosign: count }));
    expect(otherRelayer.status).toBe(400);
    expect(((await otherRelayer.json()) as { message: string }).message).toMatch(/co-signed by another server/);
    const otherMint = await applyPost(postReq(wallet), deps({ mint: Keypair.generate().publicKey }, { mayCosign: count }));
    expect(((await otherMint.json()) as { message: string }).message).toMatch(/doesn't use LuckySave's test dollars/);
    // No relayer key: nothing can be co-signed.
    expect((await applyPost(postReq(wallet), deps({}, { relayer: null, mayCosign: count }))).status).toBe(503);
    // The relayer itself can't apply.
    expect((await applyPost(postReq(RELAYER.publicKey.toBase58()), deps({}, { mayCosign: count }))).status).toBe(400);
    expect(asked).toBe(0);
  });

  it("refuses wallets the organizer removed, including removals the account no longer remembers", async () => {
    const removed = Keypair.generate().publicKey;
    const onList = await applyPost(postReq(removed.toBase58()), deps({ removed: [removed] }));
    expect(onList.status).toBe(400);
    expect(((await onList.json()) as { message: string }).message).toMatch(/removed this account/);
    // The account keeps the first 50; the 51st removal is only an EntrantRemoved event.
    const first50 = Array.from({ length: MAX_FAIR_REMOVED }, () => Keypair.generate().publicKey);
    const later = Keypair.generate().publicKey;
    const full = deps({ removed: first50 }, { removedByEvents: [later] });
    const refused = await applyPost(postReq(later.toBase58()), full);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { message: string }).message).toMatch(/removed this wallet/);
    // Someone else still gets co-signed.
    expect((await applyPost(postReq(Keypair.generate().publicKey.toBase58()), full)).status).toBe(200);
  });

  it("never pays a wallet's fee, and stops at the co-signing budget", async () => {
    const wallet = Keypair.generate().publicKey.toBase58();
    const broke = await applyPost(postReq(wallet), deps({}, { lamports: 0 }));
    expect(broke.status).toBe(400);
    expect(((await broke.json()) as { message: string }).message).toMatch(/devnet SOL/);
    const limited = await applyPost(postReq(wallet), deps({}, { mayCosign: () => ({ ok: false, retryAfterSec: 42 }) }));
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as { message: string }).message).toMatch(/42 seconds/);
  });

  it("refuses applicants the program would refuse, with a friendly message", async () => {
    const wallet = Keypair.generate().publicKey;
    const again = await applyPost(postReq(wallet.toBase58()), deps({ entrants: [wallet] }));
    expect(again.status).toBe(409);
    expect(((await again.json()) as { message: string }).message).toMatch(/already applied/);
    const late = await applyPost(postReq(wallet.toBase58()), deps({ closesAt: NOW }));
    expect(((await late.json()) as { message: string }).message).toMatch(/closed at the deadline/);
    expect((await applyPost(postReq("not-a-key"), deps())).status).toBe(400);
    // An off-curve address (a PDA) can't sign.
    expect((await applyPost(postReq(DRAW.toBase58()), deps())).status).toBe(400);
    expect((await applyPost(postReq(wallet.toBase58()), { ...deps(), mockMode: true })).status).toBe(400);
  });
});
