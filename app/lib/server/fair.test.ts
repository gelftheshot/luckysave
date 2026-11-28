import { createHash } from "node:crypto";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findFairDrawPda, findFairVaultAta, MAX_FAIR_REMOVED, type FairDrawView } from "../fair";
import { ENV_USDC_MINT, IDL, PROGRAM_ID } from "../program";
import { dueFairDraws, sortFairDraws, toFairDrawSummary } from "./fair";

const ENV_KEYS = ["NEXT_PUBLIC_PROGRAM_ID", "NEXT_PUBLIC_POOL_ID", "RELAYER_SECRET_KEY"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.doUnmock("@/lib/server/chain");
  vi.doUnmock("@/lib/server/pollar");
  vi.doUnmock("@/lib/fair");
  vi.resetModules();
});

const disc = (name: string) => [...createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)];
const ixName = (ix: TransactionInstruction) =>
  ["enter_fair_draw", "commit_fair_draw", "reveal_fair_draw", "rearm_fair_draw", "pay_fair_winner"].find(
    (n) => JSON.stringify([...ix.data.subarray(0, 8)]) === JSON.stringify(disc(n)),
  );

function live(relayer: Keypair) {
  // This file's own imports loaded lib/config before the env was set: start the routes from a clean registry.
  vi.resetModules();
  process.env.NEXT_PUBLIC_PROGRAM_ID = PROGRAM_ID.toBase58();
  process.env.NEXT_PUBLIC_POOL_ID = "1";
  process.env.RELAYER_SECRET_KEY = JSON.stringify(Array.from(relayer.secretKey));
}

const ORGANIZER = Keypair.generate().publicKey;
const ADDRESS = findFairDrawPda(ORGANIZER, BigInt(3));

function draw(relayer: PublicKey, overrides: Partial<FairDrawView> = {}): FairDrawView {
  return {
    address: ADDRESS.toBase58(),
    organizer: ORGANIZER.toBase58(),
    drawId: BigInt(3),
    relayer: relayer.toBase58(),
    mint: ENV_USDC_MINT.toBase58(),
    vault: findFairVaultAta(ADDRESS, ENV_USDC_MINT).toBase58(),
    status: "open",
    amountPerWinner: BigInt(2_000_000),
    winnersWanted: 3,
    closesAt: Math.floor(Date.now() / 1000) + 3_600,
    createdAt: 1,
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
    criteria: "",
    entrants: Array.from({ length: 6 }, () => ({ wallet: Keypair.generate().publicKey.toBase58(), via: 0 })),
    winners: [],
    paid: [],
    removed: [],
    ...overrides,
  };
}

/** Logs of a remove_entrant transaction on ADDRESS: the EntrantRemoved event, encoded like the program's emit!(). */
function removalLogs(entrant: PublicKey): string[] {
  const disc = (IDL.events ?? []).find((e) => e.name === "EntrantRemoved")!.discriminator;
  const data = Buffer.concat([Buffer.from(disc), ADDRESS.toBuffer(), entrant.toBuffer(), Buffer.alloc(32, 7), Buffer.from([4, 0])]);
  return [`Program ${PROGRAM_ID.toBase58()} invoke [1]`, `Program data: ${data.toString("base64")}`, `Program ${PROGRAM_ID.toBase58()} success`];
}

function mockChain(
  view: FairDrawView,
  opts: {
    slot?: number;
    vault?: bigint;
    missingAccounts?: boolean;
    send?: ReturnType<typeof vi.fn>;
    /** Every draw, for the all-due-draws crank (fetchFairDraws). */
    list?: FairDrawView[];
    /** Wallets removed after the first 50, seen only as EntrantRemoved events. */
    removedByEvents?: PublicKey[];
  } = {},
) {
  const sendAndConfirm = opts.send ?? vi.fn().mockResolvedValue("sig-1");
  const removals = (opts.removedByEvents ?? []).map((w, i) => ({ signature: `removal-${i}`, logs: removalLogs(w) }));
  const connection = {
    getSlot: async () => opts.slot ?? 1_000,
    getBalance: async () => 2 * LAMPORTS_PER_SOL,
    getTokenAccountBalance: async () => ({ value: { amount: String(opts.vault ?? BigInt(100_000_000)) } }),
    getMultipleAccountsInfo: async (keys: PublicKey[]) => keys.map(() => (opts.missingAccounts ? null : { data: Buffer.alloc(0) })),
    getSignaturesForAddress: async () => removals.map((r) => ({ signature: r.signature, err: null })),
    getTransactions: async (sigs: string[]) => sigs.map((sig) => ({ meta: { logMessages: removals.find((r) => r.signature === sig)?.logs ?? [] } })),
  };
  vi.doMock("@/lib/server/chain", () => ({ serverConnection: () => connection, sendAndConfirm }));
  vi.doMock("@/lib/fair", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../fair")>()),
    fetchFairDraw: async (_c: unknown, address: PublicKey) => (address.equals(ADDRESS) ? view : null),
    fetchFairDraws: async (_c: unknown, filter: { status?: string } = {}) =>
      (opts.list ?? [view]).filter((d) => !filter.status || d.status === filter.status),
  }));
  return sendAndConfirm;
}

const enterReq = (body: Record<string, unknown>, token = "pollar-token", ip = "203.0.113.1") =>
  new Request("http://localhost/api/fair/enter", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });

describe("POST /api/fair/enter", () => {
  it("enters only the verified Google user's own address, whatever the body says", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const me = Keypair.generate().publicKey;
    const someoneElse = Keypair.generate().publicKey;
    const send = mockChain(draw(relayer.publicKey));
    vi.doMock("@/lib/server/pollar", () => ({
      verifyPollarUser: async () => ({ userId: "u1", solanaAddress: me.toBase58(), email: null, walletType: "internal", authProvider: "google" }),
      isExternalWallet: () => false,
    }));
    const { POST } = await import("@/app/api/fair/enter/route");
    const res = await POST(enterReq({ draw: ADDRESS.toBase58(), entrant: someoneElse.toBase58(), owner: someoneElse.toBase58() }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, signature: "sig-1", entrant: me.toBase58(), via: 1, applicants: 7 });
    const [, ixs, signers] = send.mock.calls[0] as [unknown, TransactionInstruction[], Keypair[]];
    expect(ixName(ixs[0])).toBe("enter_fair_draw");
    expect(new PublicKey(ixs[0].data.subarray(8, 40)).equals(me)).toBe(true);
    // The relayer is both the signer (via 1) and the draw's co-signer, and signs once.
    expect(ixs[0].keys.slice(0, 2).map((k) => [k.pubkey.toBase58(), k.isSigner])).toEqual([
      [relayer.publicKey.toBase58(), true],
      [relayer.publicKey.toBase58(), true],
    ]);
    expect(signers.map((s) => s.publicKey.toBase58())).toEqual([relayer.publicKey.toBase58()]);
  });

  it("refuses a wallet removed after the first 50, which only the EntrantRemoved events remember", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const me = Keypair.generate().publicKey;
    vi.doMock("@/lib/server/pollar", () => ({
      verifyPollarUser: async () => ({ userId: "u1", solanaAddress: me.toBase58(), email: null, walletType: "internal", authProvider: "google" }),
      isExternalWallet: () => false,
    }));
    const first50 = Array.from({ length: MAX_FAIR_REMOVED }, () => Keypair.generate().publicKey.toBase58());
    const send = mockChain(draw(relayer.publicKey, { removed: first50 }), { removedByEvents: [me] });
    const { POST } = await import("@/app/api/fair/enter/route");
    const res = await POST(enterReq({ draw: ADDRESS.toBase58() }));
    expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([403, "RemovedByOrganizer"]);
    expect(send).not.toHaveBeenCalled();
  });

  it("gives one draw at most 40 Google applications every 10 minutes", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    vi.doMock("@/lib/server/pollar", () => ({
      verifyPollarUser: async () => ({
        userId: "u",
        solanaAddress: Keypair.generate().publicKey.toBase58(),
        email: null,
        walletType: "internal",
        authProvider: "google",
      }),
      isExternalWallet: () => false,
    }));
    const send = mockChain(draw(relayer.publicKey));
    const { POST } = await import("@/app/api/fair/enter/route");
    for (let i = 0; i < 40; i++) expect((await POST(enterReq({ draw: ADDRESS.toBase58() }, "t", `198.51.100.${i}`))).status).toBe(200);
    const res = await POST(enterReq({ draw: ADDRESS.toBase58() }, "t", "198.51.100.200"));
    expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([429, "RATE_LIMITED"]);
    expect(send).toHaveBeenCalledTimes(40);
  });

  it("refuses before sending: closed, already applied, someone else's relayer, other mints", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const me = Keypair.generate().publicKey;
    vi.doMock("@/lib/server/pollar", () => ({
      verifyPollarUser: async () => ({ userId: "u1", solanaAddress: me.toBase58(), email: null, walletType: "internal", authProvider: "google" }),
      isExternalWallet: () => false,
    }));
    const cases: [Partial<FairDrawView>, number, string][] = [
      [{ closesAt: 10 }, 409, "FairClosedForEntries"],
      [{ entrants: [{ wallet: me.toBase58(), via: 1 }] }, 409, "AlreadyEntered"],
      [{ removed: [me.toBase58()] }, 403, "RemovedByOrganizer"],
      [{ status: "committed" }, 409, "FairNotOpen"],
      [{ relayer: Keypair.generate().publicKey.toBase58() }, 409, "FOREIGN_RELAYER"],
      [{ mint: Keypair.generate().publicKey.toBase58() }, 409, "FOREIGN_MINT"],
    ];
    for (const [overrides, status, code] of cases) {
      vi.resetModules();
      const send = mockChain(draw(relayer.publicKey, overrides));
      const { POST } = await import("@/app/api/fair/enter/route");
      const res = await POST(enterReq({ draw: ADDRESS.toBase58() }));
      expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([status, code]);
      expect(send).not.toHaveBeenCalled();
    }
  });

  it("checks the request before asking Pollar", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const verify = vi.fn();
    vi.doMock("@/lib/server/pollar", () => ({ verifyPollarUser: verify, isExternalWallet: () => false }));
    mockChain(draw(relayer.publicKey));
    const { POST } = await import("@/app/api/fair/enter/route");
    expect((await POST(new Request("http://localhost/api/fair/enter", { method: "POST", body: "{}" }))).status).toBe(415);
    const noToken = new Request("http://localhost/api/fair/enter", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ draw: ADDRESS.toBase58() }),
    });
    expect((await POST(noToken)).status).toBe(401);
    expect((await POST(enterReq({ draw: "nope" }))).status).toBe(400);
    expect(verify).not.toHaveBeenCalled();
  });

  it("is off in demo mode", async () => {
    delete process.env.NEXT_PUBLIC_PROGRAM_ID;
    const { POST } = await import("@/app/api/fair/enter/route");
    const res = await POST(enterReq({ draw: ADDRESS.toBase58() }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, mock: true });
  });
});

const crankReq = (address = ADDRESS.toBase58()) => new Request(`http://localhost/api/fair/crank?draw=${address}`);

describe("/api/fair/crank", () => {
  it("locks any Open draw past its deadline that has applicants, whatever the vault holds", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    // An empty vault: the lock offers no grants, but the list is still locked (nothing can stay stuck).
    const send = mockChain(draw(relayer.publicKey, { closesAt: 100 }), { vault: BigInt(0) });
    const { GET } = await import("@/app/api/fair/crank/route");
    const res = await GET(crankReq());
    expect(await res.json()).toMatchObject({ ok: true, action: "commit", signature: "sig-1", stage: "picking" });
    const [, ixs] = send.mock.calls[0] as [unknown, TransactionInstruction[]];
    expect(ixName(ixs[0])).toBe("commit_fair_draw");
  });

  it("gives one draw at most 30 server-paid steps an hour", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const send = mockChain(draw(relayer.publicKey, { closesAt: 100 }));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { GET } = await import("@/app/api/fair/crank/route");
      for (let i = 0; i < 30; i++) {
        expect(await (await GET(crankReq())).json()).toMatchObject({ action: "commit" });
        vi.setSystemTime(Date.now() + 3_000); // past the 2-second per-draw lock
      }
      const res = await GET(crankReq());
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ ok: false, code: "CRANK_BUDGET", error: expect.stringMatching(/for this grant draw/) });
      expect(send).toHaveBeenCalledTimes(30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("without a draw, advances every due draw in one call: reveals first, then locks, then payments", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const now = Math.floor(Date.now() / 1000);
    const at = (seed: number, o: Partial<FairDrawView>) => draw(relayer.publicKey, { address: findFairDrawPda(ORGANIZER, BigInt(seed)).toBase58(), ...o });
    const toLock = at(10, { closesAt: now - 60 });
    const toPick = at(11, { status: "committed", closesAt: now - 600, targetSlot: BigInt(900) });
    const toPay = at(12, { status: "revealed", closesAt: now - 900, winners: [2], paid: [false] });
    const accepting = at(13, {});
    const nobody = at(14, { closesAt: now - 60, entrants: [] });
    const send = mockChain(draw(relayer.publicKey), { slot: 1_000, list: [toLock, toPick, toPay, accepting, nobody] });
    const { GET, POST } = await import("@/app/api/fair/crank/route");
    const body = (await (await GET(new Request("http://localhost/api/fair/crank"))).json()) as {
      steps: { draw: string; action: string }[];
    };
    expect(body).toMatchObject({ ok: true, mode: "all", checked: 5, due: 3, remaining: 0 });
    expect(body.steps.map((st) => [st.draw, st.action])).toEqual([
      [toPick.address, "reveal"],
      [toLock.address, "commit"],
      [toPay.address, "pay"],
    ]);
    expect(send.mock.calls.map((c) => ixName((c as [unknown, TransactionInstruction[]])[1][0]))).toEqual([
      "reveal_fair_draw",
      "commit_fair_draw",
      "pay_fair_winner",
    ]);
    // One sweep at a time: a second call right away is told to wait, and sends nothing.
    const again = await POST(new Request("http://localhost/api/fair/crank", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(await again.json()).toMatchObject({ ok: true, mode: "all", steps: [], retryAfterSec: expect.any(Number) });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("takes at most 8 draws per sweep and leaves the rest for the next call", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const now = Math.floor(Date.now() / 1000);
    const list = Array.from({ length: 10 }, (_, i) =>
      draw(relayer.publicKey, { address: findFairDrawPda(ORGANIZER, BigInt(100 + i)).toBase58(), closesAt: now - 100 + i }),
    );
    const send = mockChain(draw(relayer.publicKey), { list });
    const { GET } = await import("@/app/api/fair/crank/route");
    const body = (await (await GET(new Request("http://localhost/api/fair/crank"))).json()) as { steps: { draw: string }[] };
    expect(body).toMatchObject({ mode: "all", due: 10, remaining: 2 });
    // The oldest deadlines first.
    expect(body.steps.map((st) => st.draw)).toEqual(list.slice(0, 8).map((d) => d.address));
    expect(send).toHaveBeenCalledTimes(8);
  });

  it("reveals when both blocks exist, and re-arms when the program says the window passed", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error("Simulation failed: custom program error: 0x1775")) // TargetSlotNotReached (6005)
      .mockRejectedValueOnce(new Error("Error Code: RevealExpired. Error Number: 6036."))
      .mockResolvedValueOnce("rearm-sig");
    mockChain(draw(relayer.publicKey, { status: "committed", targetSlot: BigInt(900) }), { slot: 1_000, send });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { GET } = await import("@/app/api/fair/crank/route");
      expect(await (await GET(crankReq())).json()).toMatchObject({ action: "none", message: "Almost there." });
      vi.setSystemTime(Date.now() + 3_000); // past the 2-second per-draw lock
      expect(await (await GET(crankReq())).json()).toMatchObject({ action: "rearm", signature: "rearm-sig" });
      const names = send.mock.calls.map((c) => ixName((c as [unknown, TransactionInstruction[]])[1][0]));
      expect(names).toEqual(["reveal_fair_draw", "reveal_fair_draw", "rearm_fair_draw"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pays up to four unpaid recipients per call, the relayer paying", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const view = draw(relayer.publicKey, {
      status: "revealed",
      winnersWanted: 6,
      winners: [5, 4, 3, 2, 1, 0],
      paid: [true, false, false, false, false, false],
    });
    const send = mockChain(view, { missingAccounts: true });
    const { POST } = await import("@/app/api/fair/crank/route");
    const res = await POST(
      new Request(`http://localhost/api/fair/crank?draw=${ADDRESS.toBase58()}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
    );
    expect(await res.json()).toMatchObject({ ok: true, action: "pay", paid: [1, 2, 3, 4], remaining: 1, stage: "paying" });
    const [, ixs, signers] = send.mock.calls[0] as [unknown, TransactionInstruction[], Keypair[]];
    expect(ixs.map(ixName)).toEqual(Array(4).fill("pay_fair_winner"));
    expect(ixs.map((ix) => ix.data[8])).toEqual([1, 2, 3, 4]);
    expect(ixs[0].keys[0].pubkey.equals(relayer.publicKey)).toBe(true);
    expect(ixs[0].keys[4].pubkey.toBase58()).toBe(view.entrants[4].wallet); // recipient 1 is applicant 4
    expect(signers).toHaveLength(1);
  });

  it("pays the others one by one when one recipient's token account can't receive", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    const view = draw(relayer.publicKey, { status: "revealed", winnersWanted: 3, winners: [0, 1, 2], paid: [false, false, false] });
    const blocked = view.entrants[1].wallet; // recipient 1: its token account's owner was changed
    const send = vi.fn(async (_c: unknown, ixs: TransactionInstruction[]) => {
      if (ixs.some((ix) => ix.keys[4].pubkey.toBase58() === blocked)) {
        throw new Error("AnchorError caused by account: winner_token_account. Error Code: ConstraintTokenOwner. Error Number: 2015.");
      }
      return `sig-${ixs.map((ix) => ix.data[8]).join("")}`;
    });
    mockChain(view, { send });
    const { GET } = await import("@/app/api/fair/crank/route");
    const body = await (await GET(crankReq())).json();
    expect(body).toMatchObject({ ok: true, action: "pay", paid: [0, 2], paidSignatures: ["sig-0", "sig-2"], remaining: 1, stage: "paying" });
    expect(body.message).toMatch(/1 couldn't be paid yet/);
    // The batch first, then each recipient alone.
    expect(send.mock.calls.map((c) => (c[1] as TransactionInstruction[]).map((ix) => ix.data[8]))).toEqual([[0, 1, 2], [0], [1], [2]]);
  });

  it("refuses other mints, bad addresses and non-JSON posts, and does nothing in demo mode", async () => {
    const relayer = Keypair.generate();
    live(relayer);
    mockChain(draw(relayer.publicKey, { mint: Keypair.generate().publicKey.toBase58(), closesAt: 100 }));
    const { GET, POST } = await import("@/app/api/fair/crank/route");
    const foreign = await GET(crankReq());
    expect([foreign.status, ((await foreign.json()) as { code: string }).code]).toEqual([409, "FOREIGN_MINT"]);
    expect((await GET(crankReq("abc"))).status).toBe(400);
    expect((await POST(new Request(`http://localhost/api/fair/crank?draw=${ADDRESS.toBase58()}`, { method: "POST", body: "x" }))).status).toBe(415);

    vi.resetModules();
    delete process.env.NEXT_PUBLIC_PROGRAM_ID;
    const demo = await import("@/app/api/fair/crank/route");
    expect(await (await demo.GET(crankReq())).json()).toMatchObject({ ok: true, action: "none", mock: true });
  });
});

describe("due draws", () => {
  it("orders reveals and re-arms first, then locks, then payments, and skips draws with nothing to do", () => {
    const relayer = Keypair.generate().publicKey;
    const d = (address: string, o: Partial<FairDrawView>) => draw(relayer, { address, ...o });
    const list = [
      d("pay", { status: "revealed", winners: [0], paid: [false], closesAt: 1 }),
      d("lock-late", { closesAt: 900 }),
      d("lock-early", { closesAt: 800 }),
      d("rearm", { status: "committed", targetSlot: BigInt(100), closesAt: 950 }),
      d("wait", { status: "committed", targetSlot: BigInt(1_995) }),
      d("open", { closesAt: 5_000 }),
      d("done", { status: "revealed", winners: [0], paid: [true] }),
    ];
    expect(dueFairDraws(list, 1_000, BigInt(2_000)).map((x) => [x.draw.address, x.step.kind])).toEqual([
      ["rearm", "rearm"],
      ["lock-early", "commit"],
      ["lock-late", "commit"],
      ["pay", "pay"],
    ]);
  });
});

describe("list summaries", () => {
  it("are JSON-safe, cleaned and sorted with open draws first", () => {
    const relayer = Keypair.generate().publicKey;
    const open = draw(relayer, { name: "Study‮ grants", closesAt: 5_000 });
    const sooner = draw(relayer, { address: "B", closesAt: 4_000 });
    const old = draw(relayer, { address: "C", status: "revealed", createdAt: 10, winners: [0], paid: [true] });
    const newer = draw(relayer, { address: "D", status: "closed", createdAt: 20 });
    expect(sortFairDraws([old, open, newer, sooner]).map((d) => d.address)).toEqual(["B", ADDRESS.toBase58(), "D", "C"]);
    const summary = toFairDrawSummary(open, 1_000, relayer.toBase58());
    expect(JSON.parse(JSON.stringify(summary))).toMatchObject({
      name: "Study grants",
      amountPerWinner: "2000000",
      applicants: 6,
      stage: "accepting",
      googleSignIn: true,
    });
    expect(toFairDrawSummary(old, 1_000, null)).toMatchObject({ stage: "complete", recipients: 1, paidCount: 1, googleSignIn: false });
  });
});
