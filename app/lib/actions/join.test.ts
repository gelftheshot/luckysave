import { createHash } from "node:crypto";
import { BN } from "@anchor-lang/core";
import type { ActionGetResponse, ActionPostResponse, CompletedAction, InlineNextActionLink } from "@solana/actions";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { config } from "../config";
import { findPoolPda, findVaultAta } from "../pda";
import { getProgram, PROGRAM_ID } from "../program";
import { shortAddress } from "../format";
import {
  BLINK_ICON_PATH,
  cleanCircleName,
  joinGet,
  joinPost,
  MIN_DEPOSIT_BASE,
  parsePoolId,
  parseUsdcAmount,
} from "./join";
import { ACTION_VERSION, DEVNET_BLOCKCHAIN_ID, DEVNET_GENESIS_HASH, actionOptions } from "./spec";

// ---------- fixtures ----------

const ORIGIN = "https://luckysave.test";
const POOL_ID = BigInt(7);
const POOL = findPoolPda(PROGRAM_ID, POOL_ID);
const MINT = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const VAULT = findVaultAta(POOL, MINT);
const NOW = 1_800_000_000;
const BLOCKHASH = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
const usd = (dollars: number) => BigInt(Math.round(dollars * 1_000_000));
const disc = (name: string) => [...createHash("sha256").update(`global:${name}`).digest().subarray(0, 8)];

// Only used to encode Pool accounts; it never touches the network.
const program = getProgram(new Connection("http://127.0.0.1:8899"));

type IdlType = string | { option?: IdlType; vec?: IdlType; array?: [IdlType, number]; defined?: { name: string } };
const camel = (name: string) => name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** A zero value for every field type, so the fixture survives fields added to the IDL later. */
function zeroOf(type: IdlType): unknown {
  if (typeof type === "string") {
    if (type === "pubkey") return PublicKey.default;
    if (type === "bool") return false;
    if (type === "string") return "";
    if (/^[ui](64|128)$/.test(type)) return new BN(0);
    return 0;
  }
  if (type.option !== undefined) return null;
  if (type.vec !== undefined) return [];
  if (type.array) return Array.from({ length: type.array[1] }, () => zeroOf(type.array![0]));
  const def = program.idl.types?.find((t) => t.name.toLowerCase() === type.defined?.name.toLowerCase());
  if (def?.type.kind === "enum") return { [camel(def.type.variants[0].name)]: {} };
  if (def?.type.kind === "struct") {
    const fields = (def.type.fields ?? []) as { name: string; type: IdlType }[];
    return Object.fromEntries(fields.map((f) => [camel(f.name), zeroOf(f.type)]));
  }
  throw new Error(`no zero value for ${JSON.stringify(type)}`);
}

type PoolFixture = {
  status?: "open" | "drawing";
  round?: number;
  savers?: { owner: PublicKey; balance: bigint }[];
  prizePot?: bigint;
  nextDrawAt?: number;
  name?: string;
  creator?: PublicKey;
};

/**
 * coder.accounts.encode() writes into a fixed 1000-byte buffer, too small for a
 * full circle (64 savers), so encode with the same layout into a larger one.
 */
function encodeAccount(name: string, value: Record<string, unknown>): Buffer {
  const coder = program.coder.accounts as unknown as {
    accountLayouts: Map<string, { layout: { encode(src: unknown, b: Buffer): number } }>;
    accountDiscriminator(name: string): Buffer;
  };
  const layout = coder.accountLayouts.get(name);
  if (!layout) throw new Error(`unknown account ${name}`);
  const buffer = Buffer.alloc(16_384);
  const length = layout.layout.encode(value, buffer);
  return Buffer.concat([coder.accountDiscriminator(name), buffer.subarray(0, length)]);
}

const CREATOR = Keypair.generate().publicKey;

function encodePool(f: PoolFixture = {}): Buffer {
  const savers = f.savers ?? [
    { owner: Keypair.generate().publicKey, balance: usd(1000) },
    { owner: Keypair.generate().publicKey, balance: usd(200.5) },
    { owner: Keypair.generate().publicKey, balance: usd(34.25) },
  ];
  const total = savers.reduce((sum, s) => sum + s.balance, BigInt(0));
  const zero = zeroOf({ defined: { name: "pool" } }) as Record<string, unknown>;
  return encodeAccount("pool", {
    ...zero,
    poolId: new BN(POOL_ID.toString()),
    authority: CREATOR,
    relayer: CREATOR,
    mint: MINT,
    vault: VAULT,
    bump: 254,
    totalPrincipal: new BN(total.toString()),
    prizePot: new BN((f.prizePot ?? usd(38.42)).toString()),
    drawIntervalSecs: new BN(604_800),
    nextDrawAt: new BN(f.nextDrawAt ?? NOW + 2 * 86_400 + 4 * 3_600 + 30),
    status: f.status === "drawing" ? { drawing: {} } : { open: {} },
    round: f.round ?? 3,
    creator: f.creator ?? CREATOR,
    name: f.name ?? "",
    savers: savers.map((s) => ({
      ...(zeroOf({ defined: { name: "saver" } }) as Record<string, unknown>),
      owner: s.owner,
      balance: new BN(s.balance.toString()),
    })),
  });
}

type FakeChain = {
  pool?: Buffer | null;
  /** USDC in the wallet's ATA; null = the ATA does not exist. */
  usdc?: bigint | null;
  lamports?: number;
  failBlockhash?: boolean;
  failAll?: boolean;
};

/** The RPC methods the action uses, answered from memory. Every call is recorded. */
function fakeConnection(chain: FakeChain = {}) {
  const calls: string[] = [];
  const guard = (name: string) => {
    calls.push(name);
    if (chain.failAll) throw new Error(`fetch failed (${name})`);
  };
  const accountInfo = (address: PublicKey) =>
    address.equals(POOL) && chain.pool
      ? { data: chain.pool, executable: false, lamports: 5_000_000, owner: PROGRAM_ID, rentEpoch: 0 }
      : null;
  const connection = {
    rpcEndpoint: "http://fake.rpc",
    commitment: "confirmed",
    async getAccountInfoAndContext(address: PublicKey) {
      guard("getAccountInfoAndContext");
      return { context: { slot: 1 }, value: accountInfo(address) };
    },
    async getAccountInfo(address: PublicKey) {
      guard("getAccountInfo");
      return accountInfo(address);
    },
    async getTokenAccountBalance(address: PublicKey) {
      guard("getTokenAccountBalance");
      calls.push(`ata:${address.toBase58()}`);
      if (chain.usdc === null || chain.usdc === undefined) {
        throw new Error("failed to get token account balance: Invalid param: could not find account");
      }
      return { context: { slot: 1 }, value: { amount: chain.usdc.toString(), decimals: 6, uiAmount: null } };
    },
    async getBalance() {
      guard("getBalance");
      return chain.lamports ?? LAMPORTS_PER_SOL;
    },
    async getLatestBlockhash() {
      guard("getLatestBlockhash");
      if (chain.failBlockhash) throw new Error("fetch failed");
      return { blockhash: BLOCKHASH, lastValidBlockHeight: 4_242 };
    },
  };
  return { connection: connection as unknown as Connection, calls };
}

const getReq = (query: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/actions/join${query}`, { headers });

const postReq = (query: string, body: unknown) =>
  new Request(`${ORIGIN}/api/actions/join${query}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

function expectActionHeaders(res: Response) {
  expect(res.headers.get("access-control-allow-origin")).toBe("*");
  expect(res.headers.get("access-control-allow-methods")).toBe("GET,POST,PUT,OPTIONS");
  expect(res.headers.get("access-control-allow-headers")).toContain(
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding",
  );
  expect(res.headers.get("access-control-expose-headers")).toBe("X-Action-Version, X-Blockchain-Ids");
  expect(res.headers.get("x-action-version")).toBe(ACTION_VERSION);
  expect(res.headers.get("x-blockchain-ids")).toBe("solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1");
  expect(res.headers.get("content-type")).toContain("application/json");
}

const live = { mockMode: false, nowSecs: NOW };

// ---------- spec plumbing ----------

describe("Actions headers", () => {
  it("declares devnet by its CAIP-2 id (first 32 chars of the genesis hash)", () => {
    expect(DEVNET_BLOCKCHAIN_ID).toBe(`solana:${DEVNET_GENESIS_HASH.slice(0, 32)}`);
    expect(DEVNET_BLOCKCHAIN_ID).toBe("solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1");
  });

  it("answers OPTIONS with the CORS headers", () => {
    const res = actionOptions();
    expect(res.status).toBe(200);
    expectActionHeaders(res);
  });
});

// ---------- GET ----------

describe("GET /api/actions/join", () => {
  it("returns an ActionGetResponse with live stats and three save buttons", async () => {
    const { connection } = fakeConnection({ pool: encodePool() });
    const res = await joinGet(getReq("?pool=7"), { connection, ...live });
    expect(res.status).toBe(200);
    expectActionHeaders(res);
    expect(res.headers.get("cache-control")).toContain("s-maxage=10");

    const body = (await res.json()) as ActionGetResponse;
    expect(body.type).toBe("action");
    expect(body.icon).toBe(`${ORIGIN}${BLINK_ICON_PATH}`);
    expect(body.icon).toMatch(/^https:\/\/.+\.png$/);
    expect(body.title).toBe("Join LuckySave Circle #7");
    expect(body.description).toContain("Prize pot $38.42");
    expect(body.description).toContain("$1,234.75 saved by 3 savers");
    expect(body.description).toContain("next draw in 2d 4h");
    expect(body.description).toContain("Minimum 1 USDC");
    expect(body.description).toContain("New savings count from the draw after next.");
    expect(body.label.length).toBeGreaterThan(0);
    expect(body.disabled).toBeUndefined();
    expect(body.error).toBeUndefined();

    const actions = body.links?.actions ?? [];
    expect(actions.map((a) => a.label)).toEqual(["Save 1 USDC", "Save 5 USDC", "Save"]);
    expect(actions.every((a) => a.type === "transaction")).toBe(true);
    expect(actions[0].href).toBe(`${ORIGIN}/api/actions/join?pool=7&amount=1`);
    expect(actions[1].href).toBe(`${ORIGIN}/api/actions/join?pool=7&amount=5`);
    expect(actions[2].href).toBe(`${ORIGIN}/api/actions/join?pool=7&amount={amount}`);
    expect(actions[2].parameters).toEqual([
      expect.objectContaining({ type: "number", name: "amount", required: true, min: 1 }),
    ]);
    const pattern = new RegExp((actions[2].parameters?.[0] as { pattern: string }).pattern);
    expect(["1", "2.5", "10.123456"].every((v) => pattern.test(v))).toBe(true);
    expect(["", "abc", "1,5", "1.1234567"].some((v) => pattern.test(v))).toBe(false);
  });

  it("uses the circle's name and shows who created it", async () => {
    const { connection } = fakeConnection({ pool: encodePool({ name: "Addis Savers" }) });
    const body = (await (await joinGet(getReq("?pool=7"), { connection, ...live })).json()) as ActionGetResponse;
    expect(body.title).toBe("Join Addis Savers on LuckySave");
    expect(body.description).toContain(`Circle #7, created by ${shortAddress(CREATOR.toBase58())}.`);
    // Circle 7 is not the app's default circle, so its name is flagged as creator-chosen.
    expect(POOL_ID).not.toBe(config.poolId);
    expect(body.description).toContain("Circle names are chosen by their creators.");
  });

  it("uses NEXT_PUBLIC_POOL_ID when no pool is given", async () => {
    expect(parsePoolId(null)).toBe(config.poolId);
    const { connection } = fakeConnection({ pool: encodePool() });
    const res = await joinGet(getReq(""), { connection, ...live, defaultPoolId: POOL_ID });
    expect(res.status).toBe(200);
    expect(((await res.json()) as ActionGetResponse).title).toBe("Join LuckySave Circle #7");
  });

  it("says when the money counts in the first draw (round 0)", async () => {
    const { connection } = fakeConnection({ pool: encodePool({ round: 0, savers: [] }) });
    const body = (await (await joinGet(getReq("?pool=7"), { connection, ...live })).json()) as ActionGetResponse;
    expect(body.description).toContain("saved by 0 savers");
    expect(body.description).toContain("Savings added now count in the first draw.");
  });

  it("disables the buttons while a draw is running", async () => {
    const { connection } = fakeConnection({ pool: encodePool({ status: "drawing" }) });
    const body = (await (await joinGet(getReq("?pool=7"), { connection, ...live })).json()) as ActionGetResponse;
    expect(body.disabled).toBe(true);
    expect(body.error?.message).toMatch(/draw is happening/);
    expect(body.description).toContain("drawing now");
  });

  it("warns (without disabling) when the circle is full", async () => {
    const savers = Array.from({ length: 64 }, () => ({ owner: Keypair.generate().publicKey, balance: usd(1) }));
    const { connection } = fakeConnection({ pool: encodePool({ savers }) });
    const body = (await (await joinGet(getReq("?pool=7"), { connection, ...live })).json()) as ActionGetResponse;
    expect(body.disabled).toBeUndefined();
    expect(body.error?.message).toMatch(/full \(64 savers\)/);
  });

  it("rejects a malformed pool id with 400", async () => {
    for (const bad of ["abc", "-1", "1.5", "18446744073709551616"]) {
      const { connection, calls } = fakeConnection();
      const res = await joinGet(getReq(`?pool=${bad}`), { connection, ...live });
      expect(res.status).toBe(400);
      expectActionHeaders(res);
      expect(((await res.json()) as { message: string }).message).toMatch(/whole number/);
      expect(calls).toEqual([]);
    }
  });

  it("answers 404 for a circle that does not exist", async () => {
    const { connection } = fakeConnection({ pool: null });
    const res = await joinGet(getReq("?pool=7"), { connection, ...live });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { message: string }).message).toBe("LuckySave Circle #7 doesn't exist on Solana devnet.");
  });

  it("answers 502 with a message when the RPC fails", async () => {
    const { connection } = fakeConnection({ failAll: true });
    const res = await joinGet(getReq("?pool=7"), { connection, ...live });
    expect(res.status).toBe(502);
    expectActionHeaders(res);
    expect(((await res.json()) as { message: string }).message).toMatch(/try again/);
  });

  it("serves a labelled demo action in mock mode without touching the chain", async () => {
    const { connection, calls } = fakeConnection({ failAll: true });
    const res = await joinGet(getReq("?pool=7"), { connection, mockMode: true, nowSecs: NOW });
    expect(res.status).toBe(200);
    expectActionHeaders(res);
    const body = (await res.json()) as ActionGetResponse;
    expect(body.title).toBe("Join LuckySave Circle #7 (demo)");
    expect(body.description).toMatch(/Demo preview/);
    expect(body.description).toMatch(/Prize pot \$/);
    expect(body.links?.actions).toHaveLength(3);
    expect(calls).toEqual([]);
  });

  it("builds https links behind an https proxy", async () => {
    const { connection } = fakeConnection({ pool: encodePool() });
    const req = new Request("http://localhost:3000/api/actions/join?pool=7", { headers: { "x-forwarded-proto": "https" } });
    const body = (await (await joinGet(req, { connection, ...live })).json()) as ActionGetResponse;
    expect(body.icon).toBe(`https://localhost:3000${BLINK_ICON_PATH}`);
  });
});

// ---------- POST ----------

describe("POST /api/actions/join", () => {
  const wallet = Keypair.generate().publicKey;
  const ata = getAssociatedTokenAddressSync(MINT, wallet);
  const message = async (res: Response) => ((await res.json()) as { message: string }).message;

  it("returns an unsigned deposit transaction paid and signed by the account", async () => {
    const { connection, calls } = fakeConnection({ pool: encodePool(), usdc: usd(20) });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(200);
    expectActionHeaders(res);
    expect(calls).toContain(`ata:${ata.toBase58()}`);

    const body = (await res.json()) as ActionPostResponse & { transaction: string };
    expect(body.type).toBe("transaction");
    expect(body.message).toBe("Save 5 USDC in LuckySave Circle #7. Only you can withdraw it, anytime.");

    const tx = Transaction.from(Buffer.from(body.transaction, "base64"));
    expect(tx.feePayer?.equals(wallet)).toBe(true);
    expect(tx.recentBlockhash).toBe(BLOCKHASH);
    expect(tx.signatures).toHaveLength(1);
    expect(tx.signatures[0].publicKey.equals(wallet)).toBe(true);
    expect(tx.signatures[0].signature).toBeNull(); // unsigned: the wallet signs
    expect(tx.instructions).toHaveLength(1);

    const ix = tx.instructions[0];
    expect(ix.programId.equals(PROGRAM_ID)).toBe(true);
    expect([...ix.data.subarray(0, 8)]).toEqual(disc("deposit"));
    expect(ix.data.readBigUInt64LE(8)).toBe(usd(5));
    // deposit accounts in IDL order: owner, pool, mint, vault, owner_token_account, token_program
    expect(ix.keys.map((k) => k.pubkey.toBase58())).toEqual(
      [wallet, POOL, MINT, VAULT, ata, TOKEN_PROGRAM_ID].map((k) => k.toBase58()),
    );
    expect(ix.keys[0].isSigner).toBe(true);
    expect(ix.keys.filter((k) => k.isSigner)).toHaveLength(1);

    const next = body.links?.next as InlineNextActionLink;
    expect(next.type).toBe("inline");
    const done = next.action as CompletedAction;
    expect(done.type).toBe("completed");
    expect(done.title).toBe("You're saving in LuckySave Circle #7");
    expect(done.description).toContain(`${ORIGIN}/app`);
  });

  it("names the circle in the transaction message", async () => {
    const { connection } = fakeConnection({ pool: encodePool({ name: "Addis Savers" }), usdc: usd(20) });
    const res = await joinPost(postReq("?pool=7&amount=2.5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ActionPostResponse;
    expect(body.message).toBe("Save 2.5 USDC in Addis Savers (Circle #7). Only you can withdraw it, anytime.");
  });

  it("takes the amount from data.amount when the client sends the template unfilled", async () => {
    const { connection } = fakeConnection({ pool: encodePool(), usdc: usd(20) });
    const req = postReq("?pool=7&amount={amount}", { account: wallet.toBase58(), data: { amount: "2.5" } });
    const res = await joinPost(req, { connection, ...live });
    expect(res.status).toBe(200);
    const tx = Transaction.from(Buffer.from(((await res.json()) as { transaction: string }).transaction, "base64"));
    expect(tx.instructions[0].data.readBigUInt64LE(8)).toBe(usd(2.5));
  });

  it("lets an existing saver add to a full circle", async () => {
    const savers = Array.from({ length: 63 }, () => ({ owner: Keypair.generate().publicKey, balance: usd(1) }));
    savers.push({ owner: wallet, balance: usd(3) });
    const { connection } = fakeConnection({ pool: encodePool({ savers }), usdc: usd(20) });
    const res = await joinPost(postReq("?pool=7&amount=1", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(200);
  });

  it("explains demo mode instead of building a transaction", async () => {
    const { connection, calls } = fakeConnection({ failAll: true });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), {
      connection,
      mockMode: true,
    });
    expect(res.status).toBe(400);
    expectActionHeaders(res);
    expect(await message(res)).toMatch(/^Demo mode: .*https:\/\/luckysave\.test\/app/);
    expect(calls).toEqual([]);
  });

  it.each([
    ["a missing account", "?pool=7&amount=5", {}, /Invalid "account"/],
    ["a malformed account", "?pool=7&amount=5", { account: "not-a-key" }, /Invalid "account"/],
    ["an unparseable body", "?pool=7&amount=5", "{", /Invalid "account"/],
    ["an off-curve account (a PDA)", "?pool=7&amount=5", { account: POOL.toBase58() }, /can't sign/],
    ["a malformed pool id", "?pool=x&amount=5", { account: wallet.toBase58() }, /whole number/],
    ["no amount", "?pool=7", { account: wallet.toBase58() }, /Choose how much to save \(at least 1 USDC\)/],
    ["an unfilled template", "?pool=7&amount={amount}", { account: wallet.toBase58() }, /Choose how much/],
    ["a word", "?pool=7&amount=lots", { account: wallet.toBase58() }, /Enter the amount in USDC/],
    ["a decimal comma", "?pool=7&amount=2,5", { account: wallet.toBase58() }, /Enter the amount in USDC/],
    ["7 decimals", "?pool=7&amount=1.0000001", { account: wallet.toBase58() }, /Enter the amount in USDC/],
    ["a negative amount", "?pool=7&amount=-5", { account: wallet.toBase58() }, /Enter the amount in USDC/],
    ["less than 1 USDC", "?pool=7&amount=0.5", { account: wallet.toBase58() }, /The minimum is 1 USDC/],
    ["zero", "?pool=7&amount=0", { account: wallet.toBase58() }, /The minimum is 1 USDC/],
  ])("rejects %s with 400 before any RPC call", async (_name, query, body, expected) => {
    const { connection, calls } = fakeConnection({ pool: encodePool(), usdc: usd(20) });
    const res = await joinPost(postReq(query, body), { connection, ...live });
    expect(res.status).toBe(400);
    expectActionHeaders(res);
    expect(await message(res)).toMatch(expected);
    expect(calls).toEqual([]);
  });

  it("rejects a circle that does not exist (404)", async () => {
    const { connection } = fakeConnection({ pool: null, usdc: usd(20) });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(404);
    expect(await message(res)).toMatch(/doesn't exist/);
  });

  it("rejects while a draw is running", async () => {
    const { connection } = fakeConnection({ pool: encodePool({ status: "drawing" }), usdc: usd(20) });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(400);
    expect(await message(res)).toMatch(/draw is happening right now/);
  });

  it("rejects a new saver when the circle is full", async () => {
    const savers = Array.from({ length: 64 }, () => ({ owner: Keypair.generate().publicKey, balance: usd(1) }));
    const { connection } = fakeConnection({ pool: encodePool({ savers }), usdc: usd(20) });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(400);
    expect(await message(res)).toMatch(/is full \(64 savers\)/);
  });

  it("sends wallets without a USDC account to the faucet", async () => {
    const { connection } = fakeConnection({ pool: encodePool(), usdc: null });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(400);
    expect(await message(res)).toBe(
      "You don't have test USDC yet. Get free test USDC at https://luckysave.test/app first.",
    );
  });

  it("rejects an amount above the wallet's USDC balance", async () => {
    const { connection } = fakeConnection({ pool: encodePool(), usdc: usd(3) });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(400);
    expect(await message(res)).toMatch(/^You have 3 test USDC, less than 5\. .*https:\/\/luckysave\.test\/app/);
  });

  it("asks for devnet SOL when the wallet cannot pay the fee", async () => {
    const { connection } = fakeConnection({ pool: encodePool(), usdc: usd(20), lamports: 5_000 });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(400);
    expect(await message(res)).toMatch(/devnet SOL for the network fee/);
  });

  it("answers 500 with a message when the RPC fails", async () => {
    const { connection } = fakeConnection({ pool: encodePool(), usdc: usd(20), failBlockhash: true });
    const res = await joinPost(postReq("?pool=7&amount=5", { account: wallet.toBase58() }), { connection, ...live });
    expect(res.status).toBe(500);
    expectActionHeaders(res);
    expect(await message(res)).toMatch(/couldn't prepare your deposit/);
  });
});

describe("parsing helpers", () => {
  it("parses USDC amounts into base units", () => {
    expect(parseUsdcAmount("1")).toBe(MIN_DEPOSIT_BASE);
    expect(parseUsdcAmount(" $12.5 ")).toBe(usd(12.5));
    expect(parseUsdcAmount(3)).toBe(usd(3));
    expect(parseUsdcAmount("0.000001")).toBe(BigInt(1));
    expect(parseUsdcAmount("1e3")).toBeNull();
    expect(parseUsdcAmount(".5")).toBeNull();
    expect(parseUsdcAmount(undefined)).toBeNull();
  });

  it("renders circle names as one line of plain text", () => {
    const rlo = String.fromCodePoint(0x202e);
    const zwsp = String.fromCodePoint(0x200b);
    expect(cleanCircleName(`  Family${rlo}Fund\n${zwsp} `)).toBe("Family Fund");
    expect(cleanCircleName("Café 🎉 club")).toBe("Café 🎉 club");
    expect(cleanCircleName(`${zwsp}  `)).toBeNull();
    expect(cleanCircleName(undefined)).toBeNull();
  });

  it("parses pool ids as u64", () => {
    expect(parsePoolId("0")).toBe(BigInt(0));
    expect(parsePoolId("18446744073709551615")).toBe(BigInt("18446744073709551615"));
    expect(parsePoolId("18446744073709551616")).toBeNull();
    expect(parsePoolId("", BigInt(9))).toBe(BigInt(9));
  });
});
