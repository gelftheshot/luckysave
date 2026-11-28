import { createHash } from "node:crypto";
import { ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findPoolPda } from "../pda";
import { ENV_USDC_MINT, PROGRAM_ID, type PoolView } from "../program";

const ENV_KEYS = ["NEXT_PUBLIC_PROGRAM_ID", "NEXT_PUBLIC_POOL_ID", "RELAYER_SECRET_KEY"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.resetModules();
});

describe("circleFromParam", () => {
  it("reads the circle id like the blink's ?pool=, defaulting to the featured circle", async () => {
    const { circleFromParam } = await import("./circle");
    const { POOL_ADDRESS, POOL_ID } = await import("../program");
    expect(circleFromParam(undefined)).toEqual({ poolId: POOL_ID, address: POOL_ADDRESS, featured: true });
    expect(circleFromParam("")).toEqual({ poolId: POOL_ID, address: POOL_ADDRESS, featured: true });
    const seven = circleFromParam("7")!;
    expect(seven.poolId).toBe(BigInt(7));
    expect(seven.address.equals(findPoolPda(PROGRAM_ID, BigInt(7)))).toBe(true);
    expect(circleFromParam(7)?.poolId).toBe(BigInt(7));
    for (const bad of ["abc", "-1", "1.5", "18446744073709551616", {}, ["7"]]) expect(circleFromParam(bad)).toBeNull();
  });
});

describe("GET /api/config", () => {
  it("returns public settings and the relayer's public key, never the secret", async () => {
    const relayer = Keypair.generate();
    const secret = JSON.stringify(Array.from(relayer.secretKey));
    process.env.RELAYER_SECRET_KEY = secret;
    const { GET } = await import("@/app/api/config/route");
    const res = GET();
    const text = await res.text();
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(body.relayer).toBe(relayer.publicKey.toBase58());
    expect(Object.keys(body).sort()).toEqual(
      ["cluster", "featuredPool", "featuredPoolId", "mock", "ok", "programId", "relayer", "usdcMint"].sort(),
    );
    expect(text).not.toContain(secret.slice(1, 60));
    expect(text).not.toMatch(/secret/i);
  });

  it("says when no relayer is configured", async () => {
    delete process.env.RELAYER_SECRET_KEY;
    const { GET } = await import("@/app/api/config/route");
    expect(((await GET().json()) as { relayer: unknown }).relayer).toBeNull();
  });
});

describe("/api/crank?pool=", () => {
  it("rejects a malformed circle id before touching the chain", async () => {
    process.env.NEXT_PUBLIC_PROGRAM_ID = PROGRAM_ID.toBase58();
    process.env.NEXT_PUBLIC_POOL_ID = "1";
    delete process.env.RELAYER_SECRET_KEY;
    const { GET, POST } = await import("@/app/api/crank/route");
    const bad = await GET(new Request("http://localhost/api/crank?pool=abc"));
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/circle id/);
    // A valid id gets as far as the missing relayer key (no RPC call is made).
    const noKey = await POST(
      new Request("http://localhost/api/crank?pool=7", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
    );
    expect(noKey.status).toBe(503);
    // A POST that isn't declared as JSON is refused (other websites can't trigger it from their visitors' browsers).
    expect((await POST(new Request("http://localhost/api/crank?pool=7", { method: "POST", body: "x" }))).status).toBe(415);
  });

  it("does nothing in demo mode", async () => {
    delete process.env.NEXT_PUBLIC_PROGRAM_ID;
    const { GET } = await import("@/app/api/crank/route");
    const res = await GET(new Request("http://localhost/api/crank?pool=7"));
    expect(await res.json()).toMatchObject({ ok: true, action: "none", mock: true });
  });

  it("charges a community circle's draw budget only for a draw that happened", async () => {
    process.env.NEXT_PUBLIC_PROGRAM_ID = PROGRAM_ID.toBase58();
    process.env.NEXT_PUBLIC_POOL_ID = "1";
    process.env.RELAYER_SECRET_KEY = JSON.stringify(Array.from(Keypair.generate().secretKey));
    const address = findPoolPda(PROGRAM_ID, BigInt(7));
    const pool: PoolView = {
      address: address.toBase58(),
      poolId: BigInt(7),
      authority: Keypair.generate().publicKey.toBase58(),
      relayer: Keypair.generate().publicKey.toBase58(),
      mint: ENV_USDC_MINT.toBase58(), // the app's mint: the server cranks no other
      vault: Keypair.generate().publicKey.toBase58(),
      totalPrincipal: BigInt(5_000_000),
      prizePot: BigInt(1_000_000),
      drawIntervalSecs: 120,
      nextDrawAt: 0,
      status: "drawing",
      targetSlot: BigInt(900),
      snapshotTotal: BigInt(5_000_000),
      round: 3,
      lastWinner: PublicKey.default.toBase58(),
      lastPrize: BigInt(0),
      creator: Keypair.generate().publicKey.toBase58(),
      name: "Seven",
      savers: [],
    };
    const fakeConnection = { getSlot: async () => 1_000, getBalance: async () => 2 * LAMPORTS_PER_SOL };
    const sendAndConfirm = vi
      .fn()
      .mockRejectedValueOnce(new Error("Simulation failed: custom program error: 0x1775")) // TargetSlotNotReached (6005)
      .mockResolvedValueOnce("drawn-signature");
    vi.doMock("@/lib/server/chain", () => ({ serverConnection: () => fakeConnection, sendAndConfirm }));
    vi.doMock("@/lib/program", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../program")>()),
      fetchPool: async () => pool,
    }));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { POST } = await import("@/app/api/crank/route");
      const crank = async () => {
        vi.setSystemTime(Date.now() + 3_000); // past the 2-second per-circle lock
        const res = await POST(
          new Request("http://localhost/api/crank?pool=7", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
        );
        return { status: res.status, body: (await res.json()) as Record<string, unknown> };
      };

      // The target block was skipped: nothing was paid, so the budget is given back.
      expect(await crank()).toMatchObject({ status: 200, body: { action: "none", message: "Almost there." } });
      // The retry draws.
      expect(await crank()).toMatchObject({ status: 200, body: { action: "draw", signature: "drawn-signature", round: 4 } });
      // Another server-paid draw for this circle has to wait about 100 seconds.
      const refused = await crank();
      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ ok: false, code: "CRANK_BUDGET" });
      expect(Number(refused.body.retryAfterSec)).toBeGreaterThan(90);
      expect(sendAndConfirm).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      vi.doUnmock("@/lib/server/chain");
      vi.doUnmock("@/lib/program");
    }
  });
});

/** A circle as fetchPool returns it (circle 7, open, one saver, the app's mint). */
function makePool(overrides: Partial<PoolView> = {}): PoolView {
  const address = findPoolPda(PROGRAM_ID, BigInt(7));
  return {
    address: address.toBase58(),
    poolId: BigInt(7),
    authority: Keypair.generate().publicKey.toBase58(),
    relayer: Keypair.generate().publicKey.toBase58(),
    mint: ENV_USDC_MINT.toBase58(),
    vault: Keypair.generate().publicKey.toBase58(),
    totalPrincipal: BigInt(5_000_000),
    prizePot: BigInt(1_000_000),
    drawIntervalSecs: 120,
    nextDrawAt: 0,
    status: "open",
    targetSlot: BigInt(0),
    snapshotTotal: BigInt(0),
    round: 3,
    lastWinner: PublicKey.default.toBase58(),
    lastPrize: BigInt(0),
    creator: Keypair.generate().publicKey.toBase58(),
    name: "Seven",
    savers: [{ owner: Keypair.generate().publicKey.toBase58(), balance: BigInt(5_000_000), totalWon: BigInt(0), fresh: BigInt(0), managed: false }],
    ...overrides,
  };
}

function liveEnv(): Keypair {
  const relayer = Keypair.generate();
  process.env.NEXT_PUBLIC_PROGRAM_ID = PROGRAM_ID.toBase58();
  process.env.NEXT_PUBLIC_POOL_ID = "1";
  process.env.RELAYER_SECRET_KEY = JSON.stringify(Array.from(relayer.secretKey));
  return relayer;
}

const anchorDisc = (name: string) => [...createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)];

describe("POST /api/sweep", () => {
  const post = (body: unknown) =>
    new Request("http://localhost/api/sweep", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("validates the circle and the owner before touching the chain", async () => {
    liveEnv();
    const { POST } = await import("@/app/api/sweep/route");
    const owner = Keypair.generate().publicKey.toBase58();
    expect((await POST(post("not json"))).status).toBe(400);
    expect((await POST(post({ pool: "7" }))).status).toBe(400); // no owner
    // Too short, not base58 (0, O, I and l are not in the alphabet), 64 bytes, not a string.
    for (const bad of ["abc", "0".repeat(44), "O".repeat(44), owner + owner, 7]) {
      const res = await POST(post({ pool: "7", owner: bad }));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toMatch(/Solana address/);
    }
    const badPool = await POST(post({ pool: "-1", owner }));
    expect(badPool.status).toBe(400);
    expect(((await badPool.json()) as { error: string }).error).toMatch(/circle id/);
  });

  it("does nothing in demo mode, and needs the relayer key", async () => {
    delete process.env.NEXT_PUBLIC_PROGRAM_ID;
    const demo = await import("@/app/api/sweep/route");
    expect((await demo.POST(post({ owner: Keypair.generate().publicKey.toBase58() }))).status).toBe(503);
    vi.resetModules();
    process.env.NEXT_PUBLIC_PROGRAM_ID = PROGRAM_ID.toBase58();
    process.env.NEXT_PUBLIC_POOL_ID = "1";
    delete process.env.RELAYER_SECRET_KEY;
    const live = await import("@/app/api/sweep/route");
    expect((await live.POST(post({ owner: Keypair.generate().publicKey.toBase58() }))).status).toBe(503);
  });

  it("sweeps the owner's deposit box with sweep_deposit, and says why when the money has to wait", async () => {
    const relayer = liveEnv();
    const owner = Keypair.generate().publicKey;
    const base = makePool();
    const state = { pool: base, waiting: BigInt(0) };
    const sendAndConfirm = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "swept-signature");
    vi.doMock("@/lib/server/chain", () => ({ serverConnection: () => ({}), sendAndConfirm }));
    vi.doMock("@/lib/program", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../program")>()),
      fetchPool: async () => state.pool,
      fetchTokenAccountAmount: async () => state.waiting,
    }));
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { POST } = await import("@/app/api/sweep/route");
      const { findDepositBoxAta, findDepositBoxPda } = await import("../pda");
      const box = findDepositBoxPda(PROGRAM_ID, new PublicKey(base.address), owner);
      const sweep = async (advanceMs = 1_500) => {
        vi.setSystemTime(Date.now() + advanceMs); // past the one-sweep-a-second lock per box
        const res = await POST(post({ pool: "7", owner: owner.toBase58() }));
        return { status: res.status, body: (await res.json()) as Record<string, unknown> };
      };

      // Nothing has arrived yet: retry shortly.
      expect(await sweep()).toMatchObject({ status: 409, body: { code: "DepositBoxEmpty", retry: true, waiting: "0" } });
      // Under $1 waits in the box for a top-up.
      state.waiting = BigInt(400_000);
      const small = await sweep();
      expect(small).toMatchObject({ status: 400, body: { code: "AmountTooSmall", waiting: "400000" } });
      expect(String(small.body.error)).toMatch(/\$0\.60 more/);
      // During a draw it waits, and is added after it.
      state.waiting = BigInt(5_000_000);
      state.pool = { ...base, status: "drawing" };
      expect(await sweep()).toMatchObject({ status: 409, body: { code: "DrawInProgress", retry: true, waiting: "5000000" } });
      // A full circle keeps a newcomer's money in the box.
      const others = Array.from({ length: 64 }, () => ({ ...base.savers[0], owner: Keypair.generate().publicKey.toBase58() }));
      state.pool = { ...base, savers: others };
      expect(await sweep()).toMatchObject({ status: 409, body: { code: "PoolFull" } });
      expect(sendAndConfirm).not.toHaveBeenCalled();
      // ...but someone already saving there can still add.
      state.pool = { ...base, savers: [...others.slice(1), { ...others[0], owner: owner.toBase58() }] };
      expect(await sweep()).toMatchObject({
        status: 200,
        body: { ok: true, status: "swept", signature: "swept-signature", amount: "5000000", waiting: "0", depositBox: box.toBase58() },
      });
      // The relayer signs and pays; the instruction names this owner's box.
      const [, ixs, signers] = sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[], Keypair[]];
      expect(ixs).toHaveLength(1);
      expect([...ixs[0].data.subarray(0, 8)]).toEqual(anchorDisc("sweep_deposit"));
      expect(new PublicKey(ixs[0].data.subarray(8)).equals(owner)).toBe(true);
      expect(ixs[0].keys[0].pubkey.equals(relayer.publicKey)).toBe(true);
      expect(ixs[0].keys[4].pubkey.equals(box)).toBe(true);
      expect(ixs[0].keys[5].pubkey.equals(findDepositBoxAta(box, new PublicKey(base.mint)))).toBe(true);
      expect(signers.map((k) => k.publicKey.toBase58())).toEqual([relayer.publicKey.toBase58()]);

      // Another sweep emptied the box first: the money is in the savings already.
      sendAndConfirm.mockRejectedValueOnce(new Error("Simulation failed: custom program error: 0x1783")); // DepositBoxEmpty (6019)
      expect(await sweep()).toMatchObject({ status: 200, body: { ok: true, status: "already_swept" } });
      // One sweep a second per box.
      expect(await sweep(0)).toMatchObject({ status: 429, body: { code: "RATE_LIMITED", retry: true } });
    } finally {
      vi.useRealTimers();
      vi.doUnmock("@/lib/server/chain");
      vi.doUnmock("@/lib/program");
    }
  });
});

describe("POST /api/deposit-box", () => {
  const post = (token?: string, body: unknown = { pool: "7" }) =>
    new Request("http://localhost/api/deposit-box", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });

  it("opens the signed-in saver's own box once, in circles that use the app's relayer", async () => {
    const relayer = liveEnv();
    const user = Keypair.generate().publicKey;
    const base = makePool({ relayer: relayer.publicKey.toBase58() });
    const state = { pool: base, exists: false };
    const sendAndConfirm = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "opened-signature");
    const fakeConnection = {
      getAccountInfo: async () => (state.exists ? { data: Buffer.alloc(165) } : null),
      getBalance: async () => 2 * LAMPORTS_PER_SOL,
    };
    vi.doMock("@/lib/server/chain", () => ({ serverConnection: () => fakeConnection, sendAndConfirm }));
    vi.doMock("@/lib/program", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../program")>()),
      fetchPool: async () => state.pool,
    }));
    const verifyPollarUser = vi.fn(async () => ({ userId: "u1", solanaAddress: user.toBase58(), email: null }));
    vi.doMock("@/lib/server/pollar", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./pollar")>()),
      verifyPollarUser,
    }));
    try {
      const { POST } = await import("@/app/api/deposit-box/route");
      const { findDepositBoxAta, findDepositBoxPda } = await import("../pda");
      const box = findDepositBoxPda(PROGRAM_ID, new PublicKey(base.address), user);
      const ata = findDepositBoxAta(box, new PublicKey(base.mint));

      expect((await POST(post())).status).toBe(401); // no sign-in
      expect(verifyPollarUser).not.toHaveBeenCalled();

      // Not in a circle whose relayer is someone else's.
      state.pool = { ...base, relayer: Keypair.generate().publicKey.toBase58() };
      const foreign = await POST(post("token"));
      expect(foreign.status).toBe(409);
      expect(await foreign.json()).toMatchObject({ code: "FOREIGN_RELAYER" });

      // The box's token account is created for the user from the token, whatever the body says.
      state.pool = base;
      const opened = await POST(post("token", { pool: "7", owner: Keypair.generate().publicKey.toBase58() }));
      expect(opened.status).toBe(200);
      expect(await opened.json()).toMatchObject({
        ok: true,
        status: "opened",
        owner: user.toBase58(),
        depositBox: box.toBase58(),
        tokenAccount: ata.toBase58(),
      });
      const [, ixs] = sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[]];
      expect(ixs[0].programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).toBe(true);
      expect([...ixs[0].data]).toEqual([1]); // CreateIdempotent
      expect(ixs[0].keys.slice(0, 4).map((k) => k.pubkey.toBase58())).toEqual([
        relayer.publicKey.toBase58(), // pays the rent
        ata.toBase58(),
        box.toBase58(), // owned by the box
        base.mint,
      ]);

      // Already open: nothing is sent.
      state.exists = true;
      const again = await POST(post("token"));
      expect(await again.json()).toMatchObject({ ok: true, status: "exists" });
      expect(sendAndConfirm).toHaveBeenCalledTimes(1);
    } finally {
      vi.doUnmock("@/lib/server/chain");
      vi.doUnmock("@/lib/program");
      vi.doUnmock("@/lib/server/pollar");
    }
  });
});
