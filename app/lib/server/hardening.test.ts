// Abuse limits and payment checks of the API routes (docs/SPEC.md "API routes"), with a fake RPC.
import { createHash } from "node:crypto";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, LAMPORTS_PER_SOL, PACKET_DATA_SIZE, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findPoolPda } from "../pda";
import { ENV_USDC_MINT, PROGRAM_ID, type PoolView } from "../program";
import { MEMO_PROGRAM_ID, sponsorNamesFromSignatures } from "../sponsor";

const ENV_KEYS = ["NEXT_PUBLIC_PROGRAM_ID", "NEXT_PUBLIC_POOL_ID", "RELAYER_SECRET_KEY", "FAUCET_SECRET_KEY", "POLLAR_SECRET_KEY"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const MOCKED = ["@/lib/server/chain", "@/lib/program", "@/lib/server/pollar", "@solana/spl-token"];

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  MOCKED.forEach((m) => vi.doUnmock(m));
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.resetModules();
});

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const anchorDisc = (name: string) => [...createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)];
const key = () => Keypair.generate().publicKey;

/** Live mode with a fresh relayer key; the featured circle is id 1. */
function liveEnv(): Keypair {
  const relayer = Keypair.generate();
  process.env.NEXT_PUBLIC_PROGRAM_ID = PROGRAM_ID.toBase58();
  process.env.NEXT_PUBLIC_POOL_ID = "1";
  process.env.RELAYER_SECRET_KEY = JSON.stringify(Array.from(relayer.secretKey));
  process.env.POLLAR_SECRET_KEY = "sec_test";
  delete process.env.FAUCET_SECRET_KEY;
  return relayer;
}

function makePool(poolId: bigint, overrides: Partial<PoolView> = {}): PoolView {
  return {
    address: findPoolPda(PROGRAM_ID, poolId).toBase58(),
    poolId,
    authority: key().toBase58(),
    relayer: key().toBase58(),
    mint: ENV_USDC_MINT.toBase58(),
    vault: key().toBase58(),
    totalPrincipal: usd(5),
    prizePot: usd(1),
    drawIntervalSecs: 600,
    nextDrawAt: 0,
    status: "open",
    targetSlot: BigInt(0),
    snapshotTotal: BigInt(0),
    round: 3,
    lastWinner: PublicKey.default.toBase58(),
    lastPrize: BigInt(0),
    creator: key().toBase58(),
    name: "Seven",
    savers: [{ owner: key().toBase58(), balance: usd(5), totalWon: BigInt(0), fresh: BigInt(0), managed: false }],
    ...overrides,
  };
}

const jsonPost = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("POST /api/faucet", () => {
  function setup(opts: { faucetLamports: number; pool?: PoolView | null; faucetUsdc?: bigint; separateFaucet?: boolean }) {
    const relayer = liveEnv();
    const faucet = opts.separateFaucet ? Keypair.generate() : relayer;
    if (opts.separateFaucet) process.env.FAUCET_SECRET_KEY = JSON.stringify(Array.from(faucet.secretKey));
    const lamports = new Map<string, number>([[faucet.publicKey.toBase58(), opts.faucetLamports]]);
    const sendAndConfirm = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "faucet-signature");
    const fetchPool = vi.fn(async (_c: unknown, address: PublicKey) => (opts.pool && address.toBase58() === opts.pool.address ? opts.pool : null));
    const connection = { getBalance: async (pk: PublicKey) => lamports.get(pk.toBase58()) ?? 0 };
    vi.doMock("@/lib/server/chain", () => ({ serverConnection: () => connection, sendAndConfirm }));
    vi.doMock("@/lib/program", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../program")>()),
      fetchPool,
      fetchTokenBalance: async (_c: unknown, owner: PublicKey) => (owner.equals(faucet.publicKey) ? (opts.faucetUsdc ?? usd(100)) : BigInt(0)),
    }));
    vi.doMock("@solana/spl-token", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@solana/spl-token")>()),
      getMint: async () => ({ mintAuthority: key(), decimals: 6 }),
    }));
    return { relayer, faucet, lamports, sendAndConfirm, fetchPool };
  }
  /** The instructions and signers of the n-th transaction the faucet sent. */
  const sent = (sendAndConfirm: ReturnType<typeof setup>["sendAndConfirm"], n = 0) =>
    sendAndConfirm.mock.calls[n] as [unknown, TransactionInstruction[], Keypair[]];
  const solTransfers = (ixs: TransactionInstruction[]) => ixs.filter((ix) => ix.programId.equals(SystemProgram.programId));
  const ask = (address: string, extra: Record<string, unknown> = {}, ip = "198.51.100.1") =>
    jsonPost("http://localhost/api/faucet", { address, ...extra }, { "x-forwarded-for": ip });

  it("only serves JSON requests, to wallet addresses", async () => {
    setup({ faucetLamports: 3 * LAMPORTS_PER_SOL });
    const { POST } = await import("@/app/api/faucet/route");
    const text = new Request("http://localhost/api/faucet", { method: "POST", body: JSON.stringify({ address: key().toBase58() }) });
    expect((await POST(text)).status).toBe(415);
    const offCurve = await POST(ask(findPoolPda(PROGRAM_ID, BigInt(7)).toBase58()));
    expect(offCurve.status).toBe(400);
    expect(((await offCurve.json()) as { error: string }).error).toMatch(/wallet address/);
  });

  it("refuses circles that use another mint, and gives the grant back", async () => {
    const { sendAndConfirm } = setup({ faucetLamports: 3 * LAMPORTS_PER_SOL, pool: makePool(BigInt(7), { mint: key().toBase58() }) });
    const { POST } = await import("@/app/api/faucet/route");
    const me = key().toBase58();
    const foreign = await POST(ask(me, { pool: "7" }));
    expect(foreign.status).toBe(400);
    expect(((await foreign.json()) as { error: string }).error).toMatch(/doesn't use LuckySave's test dollars/);
    expect(sendAndConfirm).not.toHaveBeenCalled();
    // The featured circle (no pool param) still works for the same address: nothing was charged.
    const ok = await POST(ask(me));
    expect(ok.status).toBe(200);
    const [, ixs] = sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[]];
    expect(ixs.some((ix) => ix.keys.some((k) => k.pubkey.equals(ENV_USDC_MINT)))).toBe(true);
  });

  it("serves only the app's mint: another mint in the body, or a featured circle on another mint, gets a 400", async () => {
    const other = key().toBase58();
    const s = setup({ faucetLamports: 3 * LAMPORTS_PER_SOL, pool: makePool(BigInt(1), { mint: other }) });
    const { POST } = await import("@/app/api/faucet/route");
    const me = key().toBase58();

    // Asked by name: refused before any rate limit or chain read.
    for (const mint of [other, 7, { mint: other }]) {
      const res = await POST(ask(me, { mint }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ ok: false, code: "FOREIGN_MINT" });
    }
    expect(s.fetchPool).not.toHaveBeenCalled();

    // The featured circle (no pool param) whose pool uses another mint: refused too, and the grant is given back.
    const featured = await POST(ask(me, { mint: ENV_USDC_MINT.toBase58() }));
    expect(featured.status).toBe(400);
    expect(await featured.json()).toMatchObject({ code: "FOREIGN_MINT" });
    expect(s.sendAndConfirm).not.toHaveBeenCalled();

    // A circle that doesn't exist yet falls back to the app's mint, and the same address can still get its grant.
    const ok = await POST(ask(me, { pool: "9", mint: ` ${ENV_USDC_MINT.toBase58()} ` }));
    expect(ok.status).toBe(200);
    const [, ixs] = sent(s.sendAndConfirm);
    expect(ixs.some((ix) => ix.keys.some((k) => k.pubkey.equals(ENV_USDC_MINT)))).toBe(true);
    expect(ixs.some((ix) => ix.keys.some((k) => k.pubkey.toBase58() === other))).toBe(false);
  });

  it("protects the relayer's 0.3 SOL reserve when the faucet is the relayer", async () => {
    const { RELAYER_RESERVE_LAMPORTS, faucetFloors } = await import("./env");
    expect(RELAYER_RESERVE_LAMPORTS).toBe(0.3 * LAMPORTS_PER_SOL);
    expect(faucetFloors(true)).toEqual({ min: 0.35 * LAMPORTS_PER_SOL, topUps: 0.5 * LAMPORTS_PER_SOL });

    // Below the reserve plus 0.05 SOL: nothing at all.
    vi.resetModules();
    const low = setup({ faucetLamports: 0.34 * LAMPORTS_PER_SOL });
    let { POST } = await import("@/app/api/faucet/route");
    const refused = await POST(ask(key().toBase58(), { sol: true }));
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({ code: "FAUCET_LOW_SOL" });
    expect(low.sendAndConfirm).not.toHaveBeenCalled();

    // Between 0.35 and 0.5 SOL: test dollars yes, a SOL top-up no.
    vi.resetModules();
    const mid = setup({ faucetLamports: 0.45 * LAMPORTS_PER_SOL });
    ({ POST } = await import("@/app/api/faucet/route"));
    const noSol = await POST(ask(key().toBase58(), { sol: true }));
    expect(await noSol.json()).toMatchObject({ ok: true, sol: 0, solUnavailable: true });
    expect(solTransfers(sent(mid.sendAndConfirm)[1])).toHaveLength(0);

    // At 1 SOL (what the devnet relayer held): test dollars plus 0.05 SOL, enough to create a circle.
    vi.resetModules();
    const rich = setup({ faucetLamports: 1 * LAMPORTS_PER_SOL });
    ({ POST } = await import("@/app/api/faucet/route"));
    expect(await (await POST(ask(key().toBase58(), { sol: true }))).json()).toMatchObject({ ok: true, sol: 0.05 });
    const [, withSol, signers] = sent(rich.sendAndConfirm);
    expect(solTransfers(withSol)).toHaveLength(1);
    expect(signers.map((k) => k.publicKey.toBase58())).toEqual([rich.relayer.publicKey.toBase58()]);
  });

  it("tops up SOL only for a wallet that has almost none, and only when asked", async () => {
    const s = setup({ faucetLamports: 3 * LAMPORTS_PER_SOL });
    const { POST } = await import("@/app/api/faucet/route");
    // Already holds 0.02 SOL: test dollars only, and no "can't add SOL" warning.
    const funded = key();
    s.lamports.set(funded.toBase58(), 0.02 * LAMPORTS_PER_SOL);
    expect(await (await POST(ask(funded.toBase58(), { sol: true }, "198.51.100.20"))).json()).toMatchObject({
      ok: true,
      sol: 0,
      solUnavailable: false,
    });
    // A Google saver (no `sol`) never gets SOL.
    expect(await (await POST(ask(key().toBase58(), {}, "198.51.100.21"))).json()).toMatchObject({ ok: true, sol: 0 });
    // A fresh Phantom wallet gets 0.05 SOL.
    expect(await (await POST(ask(key().toBase58(), { sol: true }, "198.51.100.22"))).json()).toMatchObject({ ok: true, sol: 0.05 });
    expect([0, 1, 2].map((n) => solTransfers(sent(s.sendAndConfirm, n)[1]).length)).toEqual([0, 0, 1]);
  });

  it("sends from FAUCET_SECRET_KEY when it is set, with its own floors", async () => {
    const s = setup({ faucetLamports: 0.1 * LAMPORTS_PER_SOL, separateFaucet: true });
    const { POST } = await import("@/app/api/faucet/route");
    // 0.1 SOL is far below the relayer's floors, but a separate faucet only keeps 0.05 SOL (and tops up above 0.5).
    expect(await (await POST(ask(key().toBase58(), { sol: true }))).json()).toMatchObject({ ok: true, sol: 0, solUnavailable: true });
    const [, ixs, signers] = sent(s.sendAndConfirm);
    expect(signers.map((k) => k.publicKey.toBase58())).toEqual([s.faucet.publicKey.toBase58()]);
    expect(signers[0].publicKey.equals(s.relayer.publicKey)).toBe(false);
    // The test dollars leave the faucet's own token account.
    const faucetAta = getAssociatedTokenAddressSync(ENV_USDC_MINT, s.faucet.publicKey);
    expect(ixs.some((ix) => ix.keys.some((k) => k.pubkey.equals(faucetAta)))).toBe(true);

    vi.resetModules();
    const empty = setup({ faucetLamports: 0.04 * LAMPORTS_PER_SOL, separateFaucet: true });
    const again = await import("@/app/api/faucet/route");
    expect(await (await again.POST(ask(key().toBase58()))).json()).toMatchObject({ code: "FAUCET_LOW_SOL" });
    expect(empty.sendAndConfirm).not.toHaveBeenCalled();
  });

  it("sends $2 by default and caps grants per hour across all addresses", async () => {
    const { sendAndConfirm } = setup({ faucetLamports: 3 * LAMPORTS_PER_SOL, separateFaucet: true });
    const { POST } = await import("@/app/api/faucet/route");
    for (let i = 0; i < 40; i++) {
      const res = await POST(ask(key().toBase58(), {}, `198.51.100.${i}`));
      expect(res.status).toBe(200);
      if (i === 0) expect(await res.json()).toMatchObject({ amount: usd(2).toString() });
    }
    const capped = await POST(ask(key().toBase58(), {}, "198.51.100.250"));
    expect(capped.status).toBe(429);
    expect(sendAndConfirm).toHaveBeenCalledTimes(40);
  });

  it("serves 20 grants an hour to one network (judges share Wi-Fi), then asks it to wait", async () => {
    const { sendAndConfirm } = setup({ faucetLamports: 3 * LAMPORTS_PER_SOL, separateFaucet: true });
    const { POST } = await import("@/app/api/faucet/route");
    const venue = "203.0.113.50";
    for (let i = 0; i < 20; i++) expect((await POST(ask(key().toBase58(), {}, venue))).status).toBe(200);

    const refused = await POST(ask(key().toBase58(), {}, venue));
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: string }).error).toMatch(/from your network/);
    expect(sendAndConfirm).toHaveBeenCalledTimes(20);

    // The limit is per network: another address still gets its grant.
    expect((await POST(ask(key().toBase58(), {}, "203.0.113.51"))).status).toBe(200);
    expect(sendAndConfirm).toHaveBeenCalledTimes(21);
  });
});

describe("POST /api/credit", () => {
  type Balance = { account: PublicKey; owner: PublicKey; pre: bigint; post: bigint };
  /** A parsed payment transaction moving test dollars between token accounts. */
  function parsedTx(balances: Balance[], opts: { extraKeys?: PublicKey[]; blockTime?: number } = {}) {
    const keys = [...balances.map((b) => b.account), ...(opts.extraKeys ?? [])];
    const entry = (b: Balance, amount: bigint) => ({
      accountIndex: keys.findIndex((k) => k.equals(b.account)),
      mint: ENV_USDC_MINT.toBase58(),
      owner: b.owner.toBase58(),
      uiTokenAmount: { amount: amount.toString(), decimals: 6 },
    });
    return {
      blockTime: opts.blockTime ?? Math.floor(Date.now() / 1000),
      meta: { err: null, preTokenBalances: balances.map((b) => entry(b, b.pre)), postTokenBalances: balances.map((b) => entry(b, b.post)) },
      transaction: { message: { accountKeys: keys.map((pubkey) => ({ pubkey })) } },
    };
  }

  function setup(opts: { user?: Partial<{ walletType: string; authProvider: string }> } = {}) {
    const relayer = liveEnv();
    const user = key();
    const pool = makePool(BigInt(1), { relayer: relayer.publicKey.toBase58() });
    const state: { tx: unknown } = { tx: null };
    const getParsedTransaction = vi.fn(async () => state.tx);
    const sendAndConfirm = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "credit-signature");
    const connection = { getParsedTransaction, getBalance: async () => 2 * LAMPORTS_PER_SOL };
    vi.doMock("@/lib/server/chain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./chain")>()),
      serverConnection: () => connection,
      sendAndConfirm,
    }));
    vi.doMock("@/lib/program", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../program")>()),
      fetchPool: async () => pool,
      receiptExists: async () => false,
    }));
    const verifyPollarUser = vi.fn(async () => ({
      userId: "u1",
      solanaAddress: user.toBase58(),
      email: null,
      walletType: "internal",
      authProvider: "google",
      ...opts.user,
    }));
    vi.doMock("@/lib/server/pollar", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./pollar")>()),
      verifyPollarUser,
    }));
    return { relayer, user, pool, state, getParsedTransaction, sendAndConfirm, verifyPollarUser };
  }
  const signature = () => bs58.encode(Keypair.generate().secretKey); // any 64 bytes
  const credit = (sig: string, ip = "203.0.113.9", amount?: string) =>
    jsonPost("http://localhost/api/credit", { signature: sig, ...(amount ? { amount } : {}) }, { authorization: "Bearer t", "x-forwarded-for": ip });

  it("credits a plain payment from the user to the vault", async () => {
    const { user, pool, state, sendAndConfirm } = setup();
    const { POST } = await import("@/app/api/credit/route");
    const userAta = key();
    state.tx = parsedTx([
      { account: userAta, owner: user, pre: usd(10), post: usd(5) },
      { account: new PublicKey(pool.vault), owner: new PublicKey(pool.address), pre: usd(5), post: usd(10) },
    ]);
    const res = await POST(credit(signature(), undefined, usd(5).toString()));
    expect(await res.json()).toMatchObject({ ok: true, status: "credited", amount: usd(5).toString() });
    const [, ixs] = sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[]];
    expect(ixs).toHaveLength(1);
    expect([...ixs[0].data.subarray(0, 8)]).toEqual(anchorDisc("credit_deposit"));
  });

  it("refuses a transaction that ran the program: its money is already in someone's savings", async () => {
    const { user, pool, state, sendAndConfirm } = setup();
    const { POST } = await import("@/app/api/credit/route");
    // The user's own `deposit`: already credited on chain.
    state.tx = parsedTx(
      [
        { account: key(), owner: user, pre: usd(10), post: usd(0) },
        { account: new PublicKey(pool.vault), owner: new PublicKey(pool.address), pre: BigInt(0), post: usd(10) },
      ],
      { extraKeys: [PROGRAM_ID] },
    );
    const res = await POST(credit(signature()));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/plain payment/);
    expect(sendAndConfirm).not.toHaveBeenCalled();
  });

  it("counts what the user's accounts lost overall, not one debit", async () => {
    const { user, pool, state, sendAndConfirm } = setup();
    const { POST } = await import("@/app/api/credit/route");
    // The user moves $10 between two of their own accounts while someone else's $10 reaches the vault.
    state.tx = parsedTx([
      { account: key(), owner: user, pre: usd(10), post: usd(0) },
      { account: key(), owner: user, pre: usd(0), post: usd(10) },
      { account: key(), owner: key(), pre: usd(10), post: usd(0) },
      { account: new PublicKey(pool.vault), owner: new PublicKey(pool.address), pre: BigInt(0), post: usd(10) },
    ]);
    const res = await POST(credit(signature()));
    expect(res.status).toBe(403);
    expect(sendAndConfirm).not.toHaveBeenCalled();
  });

  it("refuses wallet sign-ins, forwarded payments older than a day, and looks once while a payment lands", async () => {
    let s = setup({ user: { walletType: "external" } });
    let { POST } = await import("@/app/api/credit/route");
    expect(await (await POST(credit(signature()))).json()).toMatchObject({ code: "EXTERNAL_WALLET" });

    vi.resetModules();
    s = setup();
    ({ POST } = await import("@/app/api/credit/route"));
    // Not visible yet: one look, then the client retries.
    const pending = await POST(credit(signature()));
    expect(pending.status).toBe(404);
    expect(await pending.json()).toMatchObject({ retry: true });
    expect(s.getParsedTransaction).toHaveBeenCalledTimes(1);
    // A payment to the forwarding address from two days ago.
    const fallbackAta = getAssociatedTokenAddressSync(ENV_USDC_MINT, s.relayer.publicKey);
    s.state.tx = parsedTx(
      [
        { account: key(), owner: s.user, pre: usd(5), post: BigInt(0) },
        { account: fallbackAta, owner: s.relayer.publicKey, pre: BigInt(0), post: usd(5) },
      ],
      { blockTime: Math.floor(Date.now() / 1000) - 2 * 24 * 3600 },
    );
    const old = await POST(credit(signature()));
    expect(old.status).toBe(400);
    expect(((await old.json()) as { error: string }).error).toMatch(/more than a day old/);
    expect(s.sendAndConfirm).not.toHaveBeenCalled();
  });

  it("limits requests per IP before asking Pollar", async () => {
    const { verifyPollarUser } = setup();
    const { POST } = await import("@/app/api/credit/route");
    for (let i = 0; i < 20; i++) await POST(credit(signature(), "203.0.113.77"));
    const limited = await POST(credit(signature(), "203.0.113.77"));
    expect(limited.status).toBe(429);
    expect(verifyPollarUser).toHaveBeenCalledTimes(20);
  });
});

describe("POST /api/withdraw", () => {
  it("limits requests per IP before asking Pollar", async () => {
    liveEnv();
    const verifyPollarUser = vi.fn(async () => {
      throw new (await import("./pollar")).AuthError(401, "SDK_AUTH_INVALID_TOKEN", "invalid");
    });
    vi.doMock("@/lib/server/pollar", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./pollar")>()),
      verifyPollarUser,
    }));
    const { POST } = await import("@/app/api/withdraw/route");
    const req = () => jsonPost("http://localhost/api/withdraw", { amount: "all" }, { authorization: "Bearer junk", "x-forwarded-for": "192.0.2.5" });
    for (let i = 0; i < 20; i++) expect((await POST(req())).status).toBe(401);
    expect((await POST(req())).status).toBe(429);
    expect(verifyPollarUser).toHaveBeenCalledTimes(20);
  });
});

describe("/api/crank: the featured circle's sponsor prize", () => {
  function setup(
    pool: PoolView,
    opts: { after?: Partial<PoolView>; sponsorUsdc?: bigint; separateFaucet?: boolean; relayerLamports?: number } = {},
  ) {
    const relayer = liveEnv();
    const faucet = opts.separateFaucet ? Keypair.generate() : relayer;
    if (opts.separateFaucet) process.env.FAUCET_SECRET_KEY = JSON.stringify(Array.from(faucet.secretKey));
    const state = { pool, calls: 0 };
    const sendAndConfirm = vi.fn<(...args: unknown[]) => Promise<string>>(async () => "sponsor-signature");
    const connection = { getSlot: async () => 1_000, getBalance: async () => opts.relayerLamports ?? 2 * LAMPORTS_PER_SOL };
    vi.doMock("@/lib/server/chain", async (importOriginal) => ({
      ...(await importOriginal<typeof import("./chain")>()),
      serverConnection: () => connection,
      sendAndConfirm,
    }));
    vi.doMock("@/lib/program", async (importOriginal) => ({
      ...(await importOriginal<typeof import("../program")>()),
      // The first read is before the crank acts; later reads see `after`.
      fetchPool: async () => (state.calls++ === 0 ? state.pool : { ...state.pool, ...opts.after }),
      fetchTokenBalance: async () => opts.sponsorUsdc ?? usd(50),
    }));
    return { relayer, faucet, state, sendAndConfirm };
  }
  const crank = async (url = "http://localhost/api/crank") => {
    const { POST } = await import("@/app/api/crank/route");
    const res = await POST(jsonPost(url, {}, { "x-forwarded-for": "192.0.2.80" }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  /** Each instruction: a LuckySave instruction's 8-byte discriminator, or an SPL Memo's text. */
  const discs = (ixs: TransactionInstruction[]) =>
    ixs.map((ix) => (ix.programId.equals(MEMO_PROGRAM_ID) ? new TextDecoder().decode(ix.data) : [...ix.data.subarray(0, 8)]));
  /** The memo that names the app's sponsor on every gift, in lib/sponsor.ts's format. */
  const MEMO = "LuckySave sponsor: LuckySave devnet sponsor";

  it("adds the sponsor prize and starts a due draw in one transaction", async () => {
    const { relayer, sendAndConfirm } = setup(makePool(BigInt(1), { prizePot: BigInt(0) }), { after: { status: "drawing" } });
    expect(await crank()).toMatchObject({ status: 200, body: { action: "start_draw", sponsored: usd(1).toString() } });
    const [, ixs, signers] = sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[], Keypair[]];
    expect(discs(ixs)).toEqual([anchorDisc("fund_prize"), MEMO, anchorDisc("start_draw")]);
    expect(signers.map((k) => k.publicKey.toBase58())).toContain(relayer.publicKey.toBase58());
  });

  it("before the draw is due it only adds the prize, once per round", async () => {
    const pool = makePool(BigInt(1), { prizePot: BigInt(0), nextDrawAt: Math.floor(Date.now() / 1000) + 300 });
    const { sendAndConfirm } = setup(pool);
    vi.useFakeTimers({ toFake: ["Date"] });
    expect(await crank()).toMatchObject({ status: 200, body: { action: "sponsored", sponsored: usd(1).toString() } });
    expect(discs((sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[]])[1])).toEqual([anchorDisc("fund_prize"), MEMO]);
    vi.setSystemTime(Date.now() + 3_000); // past the 2-second lock
    expect(await crank()).toMatchObject({ status: 200, body: { action: "none" } });
    expect(sendAndConfirm).toHaveBeenCalledTimes(1);
  });

  it("adds nothing without savers or without the sponsor's test dollars, and never for other circles", async () => {
    let s = setup(makePool(BigInt(1), { prizePot: BigInt(0), totalPrincipal: BigInt(0), savers: [] }));
    expect(await crank()).toMatchObject({ body: { action: "none", message: "Nobody is saving yet." } });
    expect(s.sendAndConfirm).not.toHaveBeenCalled();

    vi.resetModules();
    s = setup(makePool(BigInt(1), { prizePot: BigInt(0) }), { sponsorUsdc: BigInt(0) });
    expect(await crank()).toMatchObject({ body: { action: "none", message: "The prize pot is empty." } });
    expect(s.sendAndConfirm).not.toHaveBeenCalled();

    vi.resetModules();
    s = setup(makePool(BigInt(7), { prizePot: BigInt(0) }));
    expect(await crank("http://localhost/api/crank?pool=7")).toMatchObject({ body: { action: "none", message: "The prize pot is empty." } });
    expect(s.sendAndConfirm).not.toHaveBeenCalled();
  });

  it("always leaves ten faucet grants ($20) of test dollars for testers", async () => {
    // $20.50 in the faucet: paying $1 would leave less than $20, so the prize pauses (the faucet keeps working).
    let s = setup(makePool(BigInt(1), { prizePot: BigInt(0) }), { sponsorUsdc: usd(20.5) });
    expect(await crank()).toMatchObject({ body: { action: "none", message: "The prize pot is empty." } });
    expect(s.sendAndConfirm).not.toHaveBeenCalled();

    vi.resetModules();
    s = setup(makePool(BigInt(1), { prizePot: BigInt(0) }), { sponsorUsdc: usd(21), after: { status: "drawing" } });
    expect(await crank()).toMatchObject({ body: { action: "start_draw", sponsored: usd(1).toString() } });
  });

  it("names the gift on chain: a memo signed by the sponsor wallet, read back as \"LuckySave devnet sponsor\"", async () => {
    const s = setup(makePool(BigInt(1), { prizePot: BigInt(0) }), { after: { status: "drawing" }, separateFaucet: true });
    expect(await crank()).toMatchObject({ status: 200, body: { action: "start_draw" } });
    const [, ixs, signers] = s.sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[], Keypair[]];
    const memo = ixs.find((ix) => ix.programId.equals(MEMO_PROGRAM_ID));
    expect(memo).toBeDefined();
    // The memo program checks that the sponsor (faucet) wallet, which pays the prize, signed the name.
    expect(memo!.keys).toEqual([{ pubkey: s.faucet.publicKey, isSigner: true, isWritable: false }]);
    expect(signers.some((k) => k.publicKey.equals(s.faucet.publicKey))).toBe(true);
    // The pages read it back like any sponsor's name, from the RPC's memo field ("[<bytes>] <text>").
    const text = new TextDecoder().decode(memo!.data);
    expect(sponsorNamesFromSignatures([{ signature: "sig", memo: `[${memo!.data.length}] ${text}` }])).toEqual({
      sig: "LuckySave devnet sponsor",
    });
    // fund_prize, the memo and start_draw, with two signers, fit in one transaction.
    const tx = new Transaction({
      feePayer: signers[0].publicKey,
      blockhash: Keypair.generate().publicKey.toBase58(),
      lastValidBlockHeight: 1,
    }).add(...ixs);
    expect(tx.compileMessage().header.numRequiredSignatures).toBe(2);
    expect(tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length).toBeLessThanOrEqual(PACKET_DATA_SIZE);
  });

  it("serves other circles only when they use the app's mint", async () => {
    const s = setup(makePool(BigInt(7), { mint: key().toBase58() }));
    expect(await crank("http://localhost/api/crank?pool=7")).toMatchObject({ status: 409, body: { code: "FOREIGN_MINT" } });
    expect(s.sendAndConfirm).not.toHaveBeenCalled();
  });

  it("pays the sponsor prize from FAUCET_SECRET_KEY when it is set; the relayer still pays the fee", async () => {
    const s = setup(makePool(BigInt(1), { prizePot: BigInt(0) }), { after: { status: "drawing" }, separateFaucet: true });
    expect(await crank()).toMatchObject({ status: 200, body: { action: "start_draw", sponsored: usd(1).toString() } });
    const [, ixs, signers] = s.sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[], Keypair[]];
    expect(discs(ixs)).toEqual([anchorDisc("fund_prize"), MEMO, anchorDisc("start_draw")]);
    // fund_prize's first account is the funder: the faucet signs, and its own test dollars pay the prize.
    expect(ixs[0].keys[0]).toMatchObject({ isSigner: true });
    expect(ixs[0].keys[0].pubkey.equals(s.faucet.publicKey)).toBe(true);
    const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(ENV_USDC_MINT, owner);
    expect(ixs[0].keys.some((k) => k.pubkey.equals(ata(s.faucet.publicKey)))).toBe(true);
    expect(ixs[0].keys.some((k) => k.pubkey.equals(ata(s.relayer.publicKey)))).toBe(false);
    expect(signers.map((k) => k.publicKey.toBase58())).toEqual([s.relayer.publicKey.toBase58(), s.faucet.publicKey.toBase58()]);
  });

  it("still adds the prize when every dollar is new: start_draw postpones, and the prize waits for the next draw", async () => {
    const fresh = makePool(BigInt(1), {
      prizePot: BigInt(0),
      savers: [{ owner: key().toBase58(), balance: usd(5), totalWon: BigInt(0), fresh: usd(5), managed: true }],
    });
    const s = setup(fresh, { after: { status: "open", prizePot: usd(1), nextDrawAt: 4_000_000_000 } });
    expect(await crank()).toMatchObject({ status: 200, body: { action: "postponed", sponsored: usd(1).toString(), nextDrawAt: 4_000_000_000 } });
    expect(discs((s.sendAndConfirm.mock.calls[0] as [unknown, TransactionInstruction[]])[1])).toEqual([
      anchorDisc("fund_prize"),
      MEMO,
      anchorDisc("start_draw"),
    ]);
  });

  it("right after a featured draw, funds the next prize", async () => {
    const drawing = makePool(BigInt(1), { status: "drawing", targetSlot: BigInt(900), snapshotTotal: usd(5) });
    const s = setup(drawing, { after: { status: "open", prizePot: BigInt(0), round: 4 } });
    expect(await crank()).toMatchObject({ status: 200, body: { action: "draw", round: 4, sponsored: usd(1).toString() } });
    expect(s.sendAndConfirm.mock.calls.map((c) => discs((c as [unknown, TransactionInstruction[]])[1]))).toEqual([
      [anchorDisc("draw")],
      [anchorDisc("fund_prize"), MEMO],
    ]);
  });

  it("pays other circles' draws down to the relayer's 0.3 SOL reserve", async () => {
    const drawing = makePool(BigInt(7), { status: "drawing", targetSlot: BigInt(900), snapshotTotal: usd(5) });
    let s = setup(drawing, { relayerLamports: 0.4 * LAMPORTS_PER_SOL });
    expect(await crank("http://localhost/api/crank?pool=7")).toMatchObject({ status: 200, body: { action: "draw" } });
    expect(s.sendAndConfirm).toHaveBeenCalledTimes(1);

    vi.resetModules();
    s = setup(drawing, { relayerLamports: 0.29 * LAMPORTS_PER_SOL });
    expect(await crank("http://localhost/api/crank?pool=7")).toMatchObject({ status: 503, body: { code: "CRANK_BUDGET" } });
    expect(s.sendAndConfirm).not.toHaveBeenCalled();
  });
});

describe("server keys", () => {
  it("uses FAUCET_SECRET_KEY for the faucet when it is set, and the relayer otherwise", async () => {
    const relayer = liveEnv();
    let env = await import("./env");
    expect(env.getFaucet()?.publicKey.toBase58()).toBe(relayer.publicKey.toBase58());

    vi.resetModules();
    const faucet = Keypair.generate();
    process.env.FAUCET_SECRET_KEY = JSON.stringify(Array.from(faucet.secretKey));
    env = await import("./env");
    expect(env.getFaucet()?.publicKey.toBase58()).toBe(faucet.publicKey.toBase58());
    expect(env.getRelayer()?.publicKey.toBase58()).toBe(relayer.publicKey.toBase58());

    // A malformed faucet key falls back to the relayer, and only a fixed message is logged.
    vi.resetModules();
    process.env.FAUCET_SECRET_KEY = "[211,212,213]";
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    env = await import("./env");
    expect(env.getFaucet()?.publicKey.toBase58()).toBe(relayer.publicKey.toBase58());
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toMatch(/FAUCET_SECRET_KEY is invalid/);
    expect(logged).not.toMatch(/21[123]/);
  });

  it("never logs a malformed secret key", async () => {
    process.env.RELAYER_SECRET_KEY = "[201,202,203,x]";
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { getRelayer } = await import("./env");
    expect(getRelayer()).toBeNull();
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toMatch(/RELAYER_SECRET_KEY is invalid/);
    expect(logged).not.toMatch(/20[123]/);
  });
});
