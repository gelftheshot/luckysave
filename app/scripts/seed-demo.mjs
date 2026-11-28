#!/usr/bin/env node
// Seeds a small amount of real demo activity on LuckySave's LIVE devnet site, through the site's own API routes and
// the program's own instructions, and records every transaction (see docs/PROOF.md).
//
//   node scripts/seed-demo.mjs [options]
//
// Every step skips itself when it is already done (on chain, or in the progress file), so the script can be re-run:
//   a. three demo wallets, ~/.config/solana/luckysave-demo-1.json, -2 and -3 (created when missing, chmod 600).
//      They are builder-run demo wallets, not real users.
//   b. test dollars for each from the live faucet (POST /api/faucet with sol: true, as "Get test dollars" does for a
//      Phantom saver); if the faucet refuses, at most $2 from the main wallet. Devnet SOL from the main wallet only
//      when a wallet still lacks it for its own steps (the faucet's top-up normally covers it), at most 0.05 SOL each.
//   c. demo-1 saves $2 in the featured circle with the program's own `deposit`, signed by demo-1 (the Phantom path).
//   d. demo-2 saves $2 through its deposit box, as the Google path does: a USDC transfer to the box (the PDA
//      ["deposit", pool, owner]), then the live POST /api/sweep, where the relayer calls `sweep_deposit`.
//   e. demo-1 creates the circle "Dev3pack Builders" as /circles/new does (`initialize_pool` with a random id, the
//      site's relayer and the featured circle's mint; draws every 15 minutes). The main wallet sponsors its prize with
//      $1 and the memo "LuckySave sponsor: Dev3pack Builders" (lib/sponsor.ts). demo-3 joins it through the live blink
//      (POST /api/actions/join, signed by demo-3), and demo-2 saves $1 in it (the Phantom path).
//   f. runs the draws through the live crank only (GET /api/crank), every 30 seconds, until each circle has a
//      completed draw or --wait-minutes passes. Before the first draw (round 0) every deposit counts; after it, money
//      that all arrived since the last draw makes start_draw postpone by one interval.
//   h. demo-1 withdraws $1 from the featured circle once its draw is done (the rest must be 0 or at least $1).
//   g. verifies every completed draw with the app's own lib/verifyDraw.ts (and lib/guidance.ts verifySummary, as the
//      "Verify this draw" panel does), and checks that the live draw pages answer.
//
// Options:
//   --site url           the live site (default https://luckysave-lovat.vercel.app)
//   --main path          main wallet: sponsors the circle's prize and pays any fallback (default ~/.config/solana/id.json)
//   --wallet-dir dir     where the demo wallets and the progress file live (default ~/.config/solana)
//   --rpc url            a devnet RPC (default https://api.devnet.solana.com); any other cluster is refused
//   --wait-minutes n     how long the crank loop may run (default 50)
//   --no-wait            skip the crank loop and the withdrawal (steps f and h)
//   --stop-after phase   stop after: wallets, funding, featured, circle, draws or verify
//   --max-main-sol n     SOL the main wallet may spend in total, across runs (default 0.5)
//   --max-main-usdc n    test dollars the main wallet may spend in total, across runs (default 5)
//   --main-floor-sol n   never take the main wallet below this many SOL (default 3.4)
//
// Progress (public data only: public keys, signatures, the circle id) goes to <wallet-dir>/luckysave-demo-state.json.
// Needs Node 22.18+ or 24: it loads the app's own lib/*.ts with Node's TypeScript type stripping.
// Devnet only. It prints public keys and signatures, never a secret key.
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import anchor from "@anchor-lang/core";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { ComputeBudgetProgram, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import bs58 from "bs58";

const { AnchorProvider, BN, Program } = anchor;

const DEFAULT_SITE = "https://luckysave-lovat.vercel.app";
const DEVNET_RPC = "https://api.devnet.solana.com";
/** Solana devnet's genesis hash: the script refuses any other cluster. */
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const USDC = BigInt(1_000_000);
const USDC_DECIMALS = 6;
const ZERO = BigInt(0);

const CIRCLE_NAME = "Dev3pack Builders";
const CIRCLE_INTERVAL_SECS = 15 * 60;
const SPONSOR_NAME = "Dev3pack Builders";
const SPONSOR_AMOUNT = USDC;
const FEATURED_DEPOSIT = BigInt(2) * USDC; // demo-1, wallet path
const BOX_DEPOSIT = BigInt(2) * USDC; // demo-2, deposit-box path
const CIRCLE_DEPOSIT = USDC; // demo-2 in the new circle
const WITHDRAW_AMOUNT = USDC; // demo-1, after the featured draw
const FALLBACK_USDC = BigInt(2) * USDC; // per wallet, only when the faucet refuses
const FALLBACK_SOL_MAX = BigInt(50_000_000); // 0.05 SOL per wallet, in total
const TX_FEE = BigInt(10_000); // a generous fee estimate per transaction
const WALLET_KEEP = BigInt(1_000_000); // a fee payer keeps its rent-exempt minimum (0.00089 SOL); the blink asks for 0.001
const POOL_ACCOUNT_SPACE = 3958;
const TOKEN_ACCOUNT_SPACE = 165;
/** Byte offset of Pool.creator, counting the discriminator (lib/program.ts POOL_CREATOR_OFFSET). */
const POOL_CREATOR_OFFSET = 238;
const CRANK_EVERY_MS = 30_000;
const MEMO_PROGRAMS = ["MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo"];
const PHASES = ["wallets", "funding", "featured", "circle", "draws", "verify"];

function fail(message) {
  console.error(`\nError: ${message}`);
  process.exit(1);
}

// ---------- arguments ----------

let parsed;
try {
  parsed = parseArgs({
    options: {
      site: { type: "string", default: DEFAULT_SITE },
      main: { type: "string" },
      "wallet-dir": { type: "string" },
      rpc: { type: "string", default: DEVNET_RPC },
      "wait-minutes": { type: "string", default: "50" },
      "no-wait": { type: "boolean", default: false },
      "stop-after": { type: "string" },
      "max-main-sol": { type: "string", default: "0.5" },
      "max-main-usdc": { type: "string", default: "5" },
      "main-floor-sol": { type: "string", default: "3.4" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
} catch (err) {
  fail(`${err.message}\nRun with --help for usage.`);
}
const opt = parsed.values;

if (opt.help) {
  const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1);
  console.log(lines.slice(0, lines.findIndex((l) => !l.startsWith("//"))).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(0);
}

function number(raw, what, min, max) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) fail(`${what} must be a number from ${min} to ${max} (got "${raw}").`);
  return n;
}

const site = opt.site.trim().replace(/\/+$/, "");
const rpcUrl = opt.rpc.trim();
const walletDir = resolve(opt["wallet-dir"] ?? resolve(homedir(), ".config/solana"));
const mainPath = resolve(opt.main ?? resolve(homedir(), ".config/solana/id.json"));
const statePath = resolve(walletDir, "luckysave-demo-state.json");
const waitMinutes = number(opt["wait-minutes"], "--wait-minutes", 0, 240);
const maxMainLamports = BigInt(Math.round(number(opt["max-main-sol"], "--max-main-sol", 0, 10) * LAMPORTS_PER_SOL));
const maxMainUsdc = BigInt(Math.round(number(opt["max-main-usdc"], "--max-main-usdc", 0, 1000) * 1_000_000));
const mainFloorLamports = BigInt(Math.round(number(opt["main-floor-sol"], "--main-floor-sol", 0, 1000) * LAMPORTS_PER_SOL));
const stopAfter = opt["stop-after"];
if (stopAfter !== undefined && !PHASES.includes(stopAfter)) fail(`--stop-after must be one of: ${PHASES.join(", ")}.`);

// ---------- the app's own TypeScript helpers ----------

// Node strips the types of the app's lib/*.ts. Those files import each other without an extension ("./constants"),
// as the bundler allows, so this hook adds ".ts" when a relative import is not found.
const TS_HOOKS = String.raw`
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (err) {
    if (err?.code === "ERR_MODULE_NOT_FOUND" && /^\.\.?\//.test(specifier) && !/\.[a-z]+$/i.test(specifier)) {
      return next(specifier + ".ts", context);
    }
    throw err;
  }
}
export async function load(url, context, next) {
  if (url.startsWith("file:") && url.endsWith(".ts") && !url.includes("/node_modules/")) {
    return next(url, { ...context, format: "module-typescript" });
  }
  return next(url, context);
}`;

if (!process.features?.typescript) {
  fail("Run this with Node 22.18+ or 24: it loads the app's own lib/*.ts files with Node's TypeScript type stripping.");
}
register(`data:text/javascript,${encodeURIComponent(TS_HOOKS)}`);
const libUrl = (file) => new URL(`../lib/${file}`, import.meta.url).href;
const [pda, sponsorLib, circlesLib, verifyLib, guidanceLib] = await Promise.all(
  ["pda.ts", "sponsor.ts", "circles.ts", "verifyDraw.ts", "guidance.ts"].map((file) => import(libUrl(file))),
);

// ---------- small helpers ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clock = () => new Date().toISOString().slice(11, 19);
const big = (v) => BigInt(v.toString());
const bn = (v) => new BN(v.toString());
const minBig = (a, b) => (a < b ? a : b);
const explorerTx = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

function usd(base) {
  const b = BigInt(base);
  const whole = b / USDC;
  const frac = (b % USDC).toString().padStart(6, "0").replace(/0+$/, "");
  return `$${whole}${frac ? `.${frac}` : ""}`;
}

const sol = (lamports) => (Number(lamports) / LAMPORTS_PER_SOL).toFixed(4);

function countdown(secs) {
  if (secs <= 0) return "due now";
  const m = Math.floor(secs / 60);
  return m > 0 ? `in ${m}m${String(secs % 60).padStart(2, "0")}s` : `in ${secs}s`;
}

function section(title) {
  console.log(`\n== ${title}`);
}

function readKeypair(path, what) {
  let bytes;
  try {
    bytes = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    fail(`${what} (${path}) is not a JSON array of 64 numbers (the format solana-keygen writes).`);
  }
  if (!Array.isArray(bytes) || bytes.length !== 64 || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) {
    fail(`${what} (${path}) is not a JSON array of 64 numbers (the format solana-keygen writes).`);
  }
  return Keypair.fromSecretKey(Uint8Array.from(bytes));
}

// ---------- progress file (public data only) ----------

let state = {};
if (existsSync(statePath)) {
  try {
    state = JSON.parse(readFileSync(statePath, "utf8"));
  } catch {
    fail(`${statePath} is not valid JSON. Move it away to start over.`);
  }
}
state.version ??= 1;
state.txs ??= {};
state.notes ??= [];
state.mainSpent ??= { lamports: "0", usdc: "0" };
state.solGiven ??= {};

function saveState() {
  const tmp = `${statePath}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(tmp, statePath);
}

const done = (key) => Boolean(state.txs[key]);

function record(key, what, signature, extra = {}) {
  state.txs[key] = { what, signature, at: new Date().toISOString(), ...extra };
  saveState();
  console.log(`  done: ${what}\n        ${explorerTx(signature)}`);
}

function note(text) {
  if (!state.notes.includes(text)) state.notes.push(text);
  saveState();
  console.log(`  note: ${text}`);
}

// ---------- the live site ----------

/**
 * The connection never opened (for example one of the host's addresses is unreachable from this network, and
 * Node's fetch does not fall back to the next one), so the server never saw the request: safe to send again.
 */
const CONNECT_ERRORS = new Set(["UND_ERR_CONNECT_TIMEOUT", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN"]);
const neverSent = (err) => CONNECT_ERRORS.has(err?.cause?.code);

/** fetch, retried up to 3 times when the connection could not be opened (any method) or a GET failed. */
async function fetchRetrying(url, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
    } catch (err) {
      if (attempt >= 4 || !(neverSent(err) || init.method === "GET")) throw err;
      await sleep(2_000);
    }
  }
}

async function http(method, pathOrUrl, body) {
  const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${site}${pathOrUrl}`;
  const init = { method, headers: { accept: "application/json", "user-agent": "luckysave-seed-demo" } };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  try {
    const res = await fetchRetrying(url, init);
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 300) };
    }
    return { status: res.status, ok: res.ok, data: data ?? {} };
  } catch (err) {
    return { status: 0, ok: false, data: { error: `${err?.message ?? err}${err?.cause?.code ? ` (${err.cause.code})` : ""}` } };
  }
}

async function pageStatus(path) {
  try {
    const res = await fetchRetrying(`${site}${path}`, { method: "GET", headers: { accept: "text/html" } });
    await res.arrayBuffer();
    return res.status;
  } catch {
    return 0;
  }
}

// ---------- chain ----------

const connection = new Connection(rpcUrl, "confirmed");
const idl = JSON.parse(readFileSync(new URL("../lib/idl/luckysave.json", import.meta.url), "utf8"));
const POOL_DISCRIMINATOR = Uint8Array.from(idl.accounts.find((a) => a.name === "Pool")?.discriminator ?? []);
const DEPOSIT_DISCRIMINATOR = Buffer.from(idl.instructions.find((i) => i.name === "deposit")?.discriminator ?? []);
const readOnlyWallet = {
  publicKey: PublicKey.default,
  signTransaction: async () => {
    throw new Error("read-only provider");
  },
  signAllTransactions: async () => {
    throw new Error("read-only provider");
  },
};

// Set in main() from the live site's /api/config.
let programId;
let program;
let relayer;
let mint;
let featuredId;
let featuredAddress;
let mainWallet;
let demos = [];
let circle = null; // PoolView of the new circle
let poolRent = BigInt(0);
let tokenRent = BigInt(0);

class TxError extends Error {
  constructor(message, logs) {
    super(message);
    this.logs = logs ?? [];
  }
}

/** The program's error name (DrawInProgress, ...) from a failed send, or null. */
function programError(err) {
  const text = [err?.message ?? "", ...(err?.logs ?? [])].join("\n");
  const named = /Error Code: (\w+)/.exec(text);
  if (named) return named[1];
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (hex) return idl.errors.find((e) => e.code === parseInt(hex[1], 16))?.name ?? null;
  return null;
}

async function confirm(signature, lastValidBlockHeight) {
  for (let i = 0; i < 60; i++) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const status = value[0];
    if (status?.err) return { err: status.err };
    if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) return { err: null };
    if (lastValidBlockHeight && i % 5 === 4 && (await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
      return { err: "the blockhash expired before the transaction landed" };
    }
    await sleep(2_000);
  }
  return { err: "not confirmed after 2 minutes" };
}

/** Sends a signed transaction (preflight on) and waits for "confirmed"; throws with the program logs on failure. */
async function sendSigned(label, tx, lastValidBlockHeight) {
  let signature;
  try {
    signature = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  } catch (err) {
    const logs = err?.logs ?? (typeof err?.getLogs === "function" ? await err.getLogs(connection).catch(() => null) : null);
    throw new TxError(`${label}: refused before landing (${err?.message ?? err})`, logs);
  }
  const res = await confirm(signature, lastValidBlockHeight);
  if (res.err) {
    const landed = await connection
      .getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
      .catch(() => null);
    throw new TxError(`${label}: failed (${JSON.stringify(res.err)}), ${explorerTx(signature)}`, landed?.meta?.logMessages);
  }
  return signature;
}

async function send(label, ixs, signers) {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
  tx.sign(...signers);
  return sendSigned(label, tx, lastValidBlockHeight);
}

function toPoolView(address, raw) {
  return {
    address: address.toBase58(),
    poolId: big(raw.poolId),
    authority: raw.authority.toBase58(),
    relayer: raw.relayer.toBase58(),
    mint: raw.mint,
    vault: raw.vault,
    totalPrincipal: big(raw.totalPrincipal),
    prizePot: big(raw.prizePot),
    drawIntervalSecs: Number(raw.drawIntervalSecs.toString()),
    nextDrawAt: Number(raw.nextDrawAt.toString()),
    status: Object.keys(raw.status ?? {})[0]?.toLowerCase() === "drawing" ? "drawing" : "open",
    targetSlot: big(raw.targetSlot),
    round: Number(raw.round.toString()),
    lastWinner: raw.lastWinner.toBase58(),
    lastPrize: big(raw.lastPrize),
    creator: raw.creator.toBase58(),
    name: raw.name,
    savers: raw.savers.map((s) => ({
      owner: s.owner.toBase58(),
      balance: big(s.balance),
      fresh: big(s.fresh ?? 0),
      managed: s.managed === true,
    })),
  };
}

async function fetchPool(address) {
  const raw = await program.account.pool.fetchNullable(address, "confirmed");
  return raw ? toPoolView(address, raw) : null;
}

async function mustPool(address, what) {
  const pool = await fetchPool(address);
  if (!pool) throw new Error(`${what} (${address.toBase58()}) does not exist on devnet.`);
  return pool;
}

/** The circles `creator` made (getProgramAccounts with the app's filters, lib/program.ts circleFilters). */
async function circlesBy(creator) {
  const accounts = await connection.getProgramAccounts(programId, {
    commitment: "confirmed",
    filters: [
      { memcmp: { offset: 0, bytes: bs58.encode(POOL_DISCRIMINATOR) } },
      { memcmp: { offset: POOL_CREATOR_OFFSET, bytes: creator.toBase58() } },
    ],
  });
  return accounts.flatMap(({ pubkey, account }) => {
    try {
      return [toPoolView(pubkey, program.coder.accounts.decode("pool", account.data))];
    } catch {
      return [];
    }
  });
}

/** A pool that is open (not drawing), waiting up to two minutes for a running draw to finish. */
async function waitOpen(address) {
  for (let i = 0; i < 24; i++) {
    const pool = await fetchPool(address);
    if (pool?.status === "open") return pool;
    if (i === 0) console.log("  a draw is running in this circle; waiting for it to finish...");
    await sleep(5_000);
  }
  throw new Error("the circle stayed in a draw for two minutes");
}

const ata = (owner) => getAssociatedTokenAddressSync(mint, owner, true);
const isSaver = (pool, owner) => Boolean(pool?.savers.some((s) => s.owner === owner.toBase58()));

async function tokenAmount(tokenAccount) {
  try {
    return BigInt((await connection.getTokenAccountBalance(tokenAccount, "confirmed")).value.amount);
  } catch {
    return ZERO;
  }
}

const usdcOf = (owner) => tokenAmount(ata(owner));

// Instruction builders: the same instructions and accounts as lib/program.ts (buildDepositIx, buildWithdrawIx,
// buildInitializePoolIx, buildFundPrizeIx), which cannot be imported here (anchor's CommonJS build).

function depositIx(owner, pool, amount) {
  return program.methods
    .deposit(bn(amount))
    .accountsPartial({
      owner,
      pool: new PublicKey(pool.address),
      mint: pool.mint,
      vault: pool.vault,
      ownerTokenAccount: getAssociatedTokenAddressSync(pool.mint, owner),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
}

function withdrawIx(signer, owner, pool, amount) {
  return program.methods
    .withdraw(bn(amount))
    .accountsPartial({
      authoritySigner: signer,
      saverOwner: owner,
      pool: new PublicKey(pool.address),
      mint: pool.mint,
      vault: pool.vault,
      ownerTokenAccount: getAssociatedTokenAddressSync(pool.mint, owner, true),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

function initializePoolIx(p) {
  const pool = pda.findPoolPda(programId, p.poolId);
  return program.methods
    .initializePool(bn(p.poolId), p.name, new BN(p.drawIntervalSecs), p.relayer)
    .accountsPartial({
      authority: p.authority,
      pool,
      mint: p.mint,
      vault: pda.findVaultAta(pool, p.mint),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

function fundPrizeIx(funder, pool, amount) {
  return program.methods
    .fundPrize(bn(amount))
    .accountsPartial({
      funder,
      funderTokenAccount: getAssociatedTokenAddressSync(pool.mint, funder),
      pool: new PublicKey(pool.address),
      mint: pool.mint,
      vault: pool.vault,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
}

// ---------- the main wallet's budget ----------

async function checkMainBudget(what, lamports, usdc) {
  const spentLamports = BigInt(state.mainSpent.lamports);
  const spentUsdc = BigInt(state.mainSpent.usdc);
  if (spentUsdc + usdc > maxMainUsdc) {
    throw new Error(`${what}: the main wallet would spend ${usd(spentUsdc + usdc)} of test USDC in total, over its ${usd(maxMainUsdc)} budget.`);
  }
  if (spentLamports + lamports > maxMainLamports) {
    throw new Error(`${what}: the main wallet would spend ${sol(spentLamports + lamports)} SOL in total, over its ${sol(maxMainLamports)} SOL budget.`);
  }
  const balance = BigInt(await connection.getBalance(mainWallet.publicKey, "confirmed"));
  if (balance - lamports < mainFloorLamports) {
    throw new Error(`${what}: that would take the main wallet under ${sol(mainFloorLamports)} SOL (it has ${sol(balance)}).`);
  }
}

/** Adds what a main-wallet transaction really cost (its SOL balance change) to the running total. */
async function chargeMain(signature, usdc, estimateLamports) {
  let lamports = estimateLamports;
  for (let i = 0; i < 5; i++) {
    const tx = await connection
      .getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 })
      .catch(() => null);
    if (tx?.meta) {
      const keys = tx.transaction.message.staticAccountKeys ?? tx.transaction.message.accountKeys;
      const i2 = keys.findIndex((k) => k.equals(mainWallet.publicKey));
      if (i2 >= 0) lamports = BigInt(tx.meta.preBalances[i2] - tx.meta.postBalances[i2]);
      break;
    }
    await sleep(1_500);
  }
  state.mainSpent.lamports = (BigInt(state.mainSpent.lamports) + lamports).toString();
  state.mainSpent.usdc = (BigInt(state.mainSpent.usdc) + usdc).toString();
  saveState();
}

async function mainSendsUsdc(key, to, toName, amount, why) {
  await checkMainBudget(`${usd(amount)} to ${toName}`, tokenRent + TX_FEE, amount);
  const held = await usdcOf(mainWallet.publicKey);
  if (held < amount) throw new Error(`the main wallet holds ${usd(held)} of test USDC, less than ${usd(amount)}.`);
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(mainWallet.publicKey, ata(to), to, mint),
    createTransferCheckedInstruction(ata(mainWallet.publicKey), mint, ata(to), mainWallet.publicKey, amount, USDC_DECIMALS),
  ];
  const sig = await send(`main wallet sends ${usd(amount)} to ${toName}`, ixs, [mainWallet]);
  await chargeMain(sig, amount, tokenRent + TX_FEE);
  record(key, `Main wallet sends ${usd(amount)} test USDC to ${toName} (${why})`, sig, { amount: amount.toString(), signer: "main wallet" });
}

// ---------- a. wallets ----------

function phaseWallets() {
  section("a. Demo wallets (builder-run demo wallets, not real users)");
  demos = [1, 2, 3].map((n) => {
    const path = resolve(walletDir, `luckysave-demo-${n}.json`);
    const existed = existsSync(path);
    if (!existed) {
      const fresh = Keypair.generate();
      writeFileSync(path, `${JSON.stringify(Array.from(fresh.secretKey))}\n`, { mode: 0o600, flag: "wx" });
    }
    chmodSync(path, 0o600);
    const kp = readKeypair(path, `demo-${n}`);
    console.log(`  demo-${n}  ${kp.publicKey.toBase58()}  (${existed ? "loaded" : "created"} ${path})`);
    return { n, name: `demo-${n}`, kp, pk: kp.publicKey };
  });
  state.wallets = Object.fromEntries(demos.map((d) => [d.name, d.pk.toBase58()]));
  saveState();
}

// ---------- b. funding ----------

/** SOL a demo wallet still needs for the steps it has left (plus what it must keep). */
function lamportsNeeded(d) {
  let need = WALLET_KEEP;
  if (d.n === 1) {
    if (!done("featured:deposit:demo-1")) need += TX_FEE;
    if (!done("circle:create")) need += poolRent + tokenRent + TX_FEE;
    if (!done("featured:withdraw:demo-1")) need += TX_FEE;
  } else if (d.n === 2) {
    if (!done("featured:box-transfer:demo-2") && !done("featured:sweep:demo-2")) need += tokenRent + TX_FEE;
    if (!done("circle:deposit:demo-2")) need += TX_FEE;
  } else if (!done("circle:blink-join:demo-3")) {
    need += TX_FEE;
  }
  return need;
}

async function phaseFunding(featured) {
  section("b. Test dollars (live faucet) and devnet SOL");
  for (const d of demos) {
    if (done(`faucet:${d.name}`) || done(`fallback-usdc:${d.name}`)) {
      console.log(`  ${d.name}: already funded`);
      continue;
    }
    const held = await usdcOf(d.pk);
    if (held > ZERO || isSaver(featured, d.pk)) {
      console.log(`  ${d.name}: already holds ${usd(held)} or is saving; no faucet request`);
      continue;
    }
    console.log(`  ${d.name}: POST ${site}/api/faucet {"address": "${d.pk.toBase58()}", "sol": true}`);
    const res = await http("POST", "/api/faucet", { address: d.pk.toBase58(), sol: true });
    if (res.ok && res.data.ok && res.data.signature) {
      const solSent = Number(res.data.sol ?? 0);
      record(
        `faucet:${d.name}`,
        `Live faucet (POST /api/faucet) sends ${usd(res.data.amount)} test USDC${solSent > 0 ? ` and ${solSent} devnet SOL` : ""} to ${d.name}`,
        res.data.signature,
        { amount: String(res.data.amount), sol: solSent, signer: "the site's faucet wallet (the relayer)" },
      );
      if (res.data.solUnavailable) note(`the faucet could not add SOL for ${d.name} (solUnavailable)`);
    } else {
      const why = `HTTP ${res.status}: ${res.data.error ?? JSON.stringify(res.data)}`;
      note(`the live faucet refused ${d.name} (${why}); the main wallet sent at most $2 instead`);
      await mainSendsUsdc(`fallback-usdc:${d.name}`, d.pk, d.name, FALLBACK_USDC, "the faucet refused");
    }
    await sleep(2_000);
  }

  for (const d of demos) {
    const need = lamportsNeeded(d);
    const have = BigInt(await connection.getBalance(d.pk, "confirmed"));
    if (have >= need) {
      console.log(`  ${d.name}: ${sol(have)} SOL, enough for its steps`);
      continue;
    }
    const given = BigInt(state.solGiven[d.name] ?? "0");
    const amount = minBig(need - have, FALLBACK_SOL_MAX - given);
    if (amount <= ZERO) throw new Error(`${d.name} needs ${sol(need - have)} more SOL, but already got its 0.05 SOL from the main wallet.`);
    await checkMainBudget(`${sol(amount)} SOL to ${d.name}`, amount + TX_FEE, ZERO);
    const sig = await send(`main wallet sends SOL to ${d.name}`, [SystemProgram.transfer({ fromPubkey: mainWallet.publicKey, toPubkey: d.pk, lamports: amount })], [mainWallet]);
    await chargeMain(sig, ZERO, amount + TX_FEE);
    state.solGiven[d.name] = (given + amount).toString();
    record(`fallback-sol:${d.name}:${Date.now()}`, `Main wallet sends ${sol(amount)} devnet SOL to ${d.name} (the faucet's top-up did not cover it)`, sig, {
      lamports: amount.toString(),
      signer: "main wallet",
    });
  }
}

// ---------- c/d. the featured circle ----------

async function liveSweep(d, poolId, key) {
  for (let attempt = 1; attempt <= 12; attempt++) {
    const res = await http("POST", "/api/sweep", { pool: poolId.toString(), owner: d.pk.toBase58() });
    if (res.ok && res.data.ok) {
      if (res.data.status === "swept" && res.data.signature) {
        record(
          key,
          `Live sweep (POST /api/sweep): the relayer, as fee payer only, calls sweep_deposit and moves ${usd(res.data.amount)} from ${d.name}'s deposit box into its savings`,
          res.data.signature,
          { amount: String(res.data.amount), depositBox: res.data.depositBox, signer: "relayer (fee payer)" },
        );
      } else {
        console.log(`  the deposit box was already swept (${res.data.status})`);
      }
      return;
    }
    const code = String(res.data.code ?? "");
    console.log(`  sweep attempt ${attempt}: HTTP ${res.status} ${code} ${res.data.error ?? ""}`.trimEnd());
    if (code === "DepositBoxEmpty") await sleep(2_500);
    else if (code === "DrawInProgress") await sleep(10_000);
    else if (code === "RATE_LIMITED" || res.status === 0 || res.status >= 500) await sleep(4_000);
    else throw new Error(`the live sweep refused: HTTP ${res.status} ${JSON.stringify(res.data)}`);
  }
  throw new Error("the live sweep did not go through after 12 attempts; the money waits in the deposit box");
}

async function phaseFeatured() {
  section("c/d. Saving in the featured circle (LuckySave Global)");
  const [d1, d2] = demos;
  let pool = await mustPool(featuredAddress, "The featured circle");
  const box = pda.findDepositBoxPda(programId, featuredAddress, d2.pk);
  const boxAta = pda.findDepositBoxAta(box, mint);

  // d (part 1). demo-2 pays its deposit box first. Nobody but demo-2 can ever be credited with it.
  if (done("featured:sweep:demo-2") || (isSaver(pool, d2.pk) && (await tokenAmount(boxAta)) === ZERO)) {
    console.log("  demo-2 already saves in the featured circle (deposit box)");
  } else if (!done("featured:box-transfer:demo-2")) {
    const waiting = await tokenAmount(boxAta);
    const amount = BOX_DEPOSIT - waiting;
    if (amount > ZERO) {
      const held = await usdcOf(d2.pk);
      if (held < amount) throw new Error(`demo-2 holds ${usd(held)}, less than the ${usd(amount)} for its deposit box.`);
      // The app opens the box's token account with /api/deposit-box (it needs a Google sign-in); demo-2 sends the
      // same idempotent Associated Token instruction itself, then the payment.
      const ixs = [
        createAssociatedTokenAccountIdempotentInstruction(d2.pk, boxAta, box, mint),
        createTransferCheckedInstruction(ata(d2.pk), mint, boxAta, d2.pk, amount, USDC_DECIMALS),
      ];
      const sig = await send("demo-2 pays its deposit box", ixs, [d2.kp]);
      record(
        "featured:box-transfer:demo-2",
        `demo-2 pays ${usd(amount)} into its deposit box ${box.toBase58()} (a plain USDC transfer to the box PDA's token account, signed by demo-2)`,
        sig,
        { amount: amount.toString(), depositBox: box.toBase58(), depositBoxTokenAccount: boxAta.toBase58(), signer: "demo-2" },
      );
    } else {
      console.log(`  demo-2's deposit box already holds ${usd(waiting)}`);
    }
  }

  // c. demo-1 saves with the program's own `deposit`, signed by its wallet.
  pool = await fetchPool(featuredAddress);
  if (done("featured:deposit:demo-1") || isSaver(pool, d1.pk)) {
    console.log("  demo-1 already saves in the featured circle");
  } else {
    pool = await waitOpen(featuredAddress);
    const held = await usdcOf(d1.pk);
    if (held < FEATURED_DEPOSIT) throw new Error(`demo-1 holds ${usd(held)}, less than ${usd(FEATURED_DEPOSIT)}.`);
    const sig = await send("demo-1 deposits", [await depositIx(d1.pk, pool, FEATURED_DEPOSIT)], [d1.kp]);
    record("featured:deposit:demo-1", `demo-1 saves ${usd(FEATURED_DEPOSIT)} in LuckySave Global with the program's own deposit, signed by its wallet (the Phantom path)`, sig, {
      amount: FEATURED_DEPOSIT.toString(),
      signer: "demo-1",
    });
  }

  // d (part 2). The live sweep: permissionless, the box decides who is credited.
  if (!done("featured:sweep:demo-2")) {
    if ((await tokenAmount(boxAta)) > ZERO) {
      console.log(`  demo-2: POST ${site}/api/sweep {"pool": "${featuredId}", "owner": "${d2.pk.toBase58()}"}`);
      await liveSweep(d2, featuredId, "featured:sweep:demo-2");
    } else {
      console.log("  demo-2's deposit box is empty: nothing to sweep");
    }
  }
}

// ---------- e. the new circle ----------

async function findOrCreateCircle(d1) {
  if (state.circle?.poolId) {
    const address = pda.findPoolPda(programId, BigInt(state.circle.poolId));
    const pool = await fetchPool(address);
    if (pool) {
      console.log(`  "${pool.name}" exists: circle ${pool.poolId} (${pool.address})`);
      return pool;
    }
    console.log(`  the progress file names circle ${state.circle.poolId}, which is not on chain; looking again`);
  }
  const found = (await circlesBy(d1.pk)).find((p) => p.name === CIRCLE_NAME);
  if (found) {
    state.circle = { poolId: found.poolId.toString(), address: found.address, name: found.name, intervalSecs: found.drawIntervalSecs, creator: found.creator };
    saveState();
    console.log(`  found "${found.name}" created by demo-1: circle ${found.poolId} (${found.address})`);
    return found;
  }

  // As /circles/new does (lib/actions.ts createCircle): a random id nobody has used, the site's relayer (so Google
  // savers can join) and the featured circle's mint (so the faucet works in it).
  const name = circlesLib.checkCircleName(CIRCLE_NAME);
  if (!name.ok) throw new Error(name.error);
  const circleRelayer = relayer ?? d1.pk;
  let poolId = circlesLib.randomPoolId();
  for (let i = 0; i < 5 && (await connection.getAccountInfo(pda.findPoolPda(programId, poolId), "confirmed")); i++) {
    poolId = circlesLib.randomPoolId();
  }
  const address = pda.findPoolPda(programId, poolId);
  const ix = await initializePoolIx({
    authority: d1.pk,
    poolId,
    name: name.name,
    drawIntervalSecs: CIRCLE_INTERVAL_SECS,
    relayer: circleRelayer,
    mint,
  });
  const sig = await send(`demo-1 creates "${name.name}"`, [ix], [d1.kp]);
  state.circle = { poolId: poolId.toString(), address: address.toBase58(), name: name.name, intervalSecs: CIRCLE_INTERVAL_SECS, creator: d1.pk.toBase58() };
  record(
    "circle:create",
    `demo-1 creates the Prize Circle "${name.name}" (initialize_pool: draws every 15 minutes, the site's relayer, the featured circle's mint, a random id)`,
    sig,
    { poolId: poolId.toString(), address: address.toBase58(), signer: "demo-1" },
  );
  return mustPool(address, "The new circle");
}

/** demo-3's blink transaction must be exactly one `deposit` of `amount` into the circle, paid and signed by demo-3. */
function checkBlinkTransaction(tx, payer, pool, amount) {
  if (!tx.feePayer?.equals(payer)) throw new Error("the blink's transaction has another fee payer");
  if (tx.compileMessage().header.numRequiredSignatures !== 1) throw new Error("the blink's transaction asks for more than one signature");
  const allowed = [programId.toBase58(), ComputeBudgetProgram.programId.toBase58(), ...MEMO_PROGRAMS];
  for (const ix of tx.instructions) {
    if (!allowed.includes(ix.programId.toBase58())) throw new Error(`the blink's transaction calls an unexpected program, ${ix.programId.toBase58()}`);
  }
  const ours = tx.instructions.filter((ix) => ix.programId.equals(programId));
  if (ours.length !== 1 || !Buffer.from(ours[0].data.subarray(0, 8)).equals(DEPOSIT_DISCRIMINATOR)) {
    throw new Error("the blink's transaction is not one LuckySave deposit");
  }
  if (Buffer.from(ours[0].data).readBigUInt64LE(8) !== amount) throw new Error("the blink's deposit has another amount");
  const keys = ours[0].keys.map((k) => k.pubkey.toBase58());
  if (keys[0] !== payer.toBase58() || keys[1] !== pool.address) throw new Error("the blink's deposit names another saver or circle");
}

async function phaseCircle() {
  section(`e. The Prize Circle "${CIRCLE_NAME}"`);
  const [d1, d2, d3] = demos;
  circle = await findOrCreateCircle(d1);
  const circleAddress = new PublicKey(circle.address);
  const circleId = circle.poolId;

  // The main wallet sponsors the prize: fund_prize plus the memo "LuckySave sponsor: <name>", as FundPrize.tsx sends it.
  if (done("circle:sponsor")) {
    console.log("  the prize is already sponsored");
  } else {
    const sigs = await connection.getSignaturesForAddress(circleAddress, { limit: 50 }, "confirmed");
    const named = sponsorLib.sponsorNamesFromSignatures(sigs);
    const earlier = Object.entries(named).find(([, n]) => n === SPONSOR_NAME);
    if (earlier) {
      record("circle:sponsor", `Main wallet sponsors the circle's prize: fund_prize ${usd(SPONSOR_AMOUNT)} with the memo "${sponsorLib.sponsorMemo(SPONSOR_NAME)}"`, earlier[0], {
        amount: SPONSOR_AMOUNT.toString(),
        signer: "main wallet",
      });
    } else {
      await checkMainBudget("the sponsor prize", TX_FEE, SPONSOR_AMOUNT);
      const held = await usdcOf(mainWallet.publicKey);
      if (held < SPONSOR_AMOUNT) throw new Error(`the main wallet holds ${usd(held)}, less than the ${usd(SPONSOR_AMOUNT)} prize.`);
      const ixs = [await fundPrizeIx(mainWallet.publicKey, circle, SPONSOR_AMOUNT), sponsorLib.buildSponsorMemoIx(SPONSOR_NAME, mainWallet.publicKey)];
      const sig = await send("main wallet sponsors the prize", ixs, [mainWallet]);
      await chargeMain(sig, SPONSOR_AMOUNT, TX_FEE);
      record("circle:sponsor", `Main wallet sponsors the circle's prize: fund_prize ${usd(SPONSOR_AMOUNT)} with the memo "${sponsorLib.sponsorMemo(SPONSOR_NAME)}"`, sig, {
        amount: SPONSOR_AMOUNT.toString(),
        signer: "main wallet",
      });
    }
  }

  // demo-3 joins through the live blink: GET the action, POST {account}, sign what comes back, send it.
  circle = await mustPool(circleAddress, "The new circle");
  if (done("circle:blink-join:demo-3") || isSaver(circle, d3.pk)) {
    console.log("  demo-3 already saves in the circle");
  } else {
    const action = await http("GET", `/api/actions/join?pool=${circleId}`);
    if (!action.ok) throw new Error(`the blink GET answered HTTP ${action.status}: ${JSON.stringify(action.data)}`);
    console.log(`  blink: "${action.data.title}" (${(action.data.links?.actions ?? []).map((a) => a.label).join(" | ")})`);
    const held = await usdcOf(d3.pk);
    const amount = held >= BigInt(2) * USDC ? BigInt(2) * USDC : USDC;
    if (held < amount) throw new Error(`demo-3 holds ${usd(held)}, less than ${usd(amount)}.`);
    const whole = (amount / USDC).toString();
    const href = `${site}/api/actions/join?pool=${circleId}&amount=${whole}`;
    const offered = (action.data.links?.actions ?? []).some((a) => {
      const u = new URL(String(a.href).replace("{amount}", whole), site);
      return u.pathname === "/api/actions/join" && u.searchParams.get("pool") === String(circleId) && u.searchParams.get("amount") === whole;
    });
    if (!offered) throw new Error("the blink does not offer that amount");
    console.log(`  demo-3: POST ${href} {"account": "${d3.pk.toBase58()}"}`);
    const post = await http("POST", href, { account: d3.pk.toBase58() });
    if (!post.ok || typeof post.data.transaction !== "string") {
      throw new Error(`the blink POST answered HTTP ${post.status}: ${post.data.message ?? post.data.error ?? JSON.stringify(post.data)}`);
    }
    const tx = Transaction.from(Buffer.from(post.data.transaction, "base64"));
    checkBlinkTransaction(tx, d3.pk, circle, amount);
    tx.partialSign(d3.kp);
    const { lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
    const sig = await sendSigned("demo-3 signs the blink's transaction", tx, lastValidBlockHeight);
    record("circle:blink-join:demo-3", `demo-3 joins the circle through the live blink (POST /api/actions/join, ${usd(amount)}), the server-built deposit signed by demo-3`, sig, {
      amount: amount.toString(),
      signer: "demo-3",
      message: post.data.message,
    });
  }

  // demo-2 saves $1 in the circle (the Phantom path), with $1 from the main wallet if it has none left.
  circle = await mustPool(circleAddress, "The new circle");
  if (done("circle:deposit:demo-2") || isSaver(circle, d2.pk)) {
    console.log("  demo-2 already saves in the circle");
  } else {
    const held = await usdcOf(d2.pk);
    if (held < CIRCLE_DEPOSIT) {
      await mainSendsUsdc("fund:circle-usdc:demo-2", d2.pk, "demo-2", CIRCLE_DEPOSIT - held, "for its $1 in the new circle; its faucet dollars are in the featured circle");
    }
    circle = await waitOpen(circleAddress);
    const sig = await send("demo-2 deposits in the circle", [await depositIx(d2.pk, circle, CIRCLE_DEPOSIT)], [d2.kp]);
    record("circle:deposit:demo-2", `demo-2 saves ${usd(CIRCLE_DEPOSIT)} in "${CIRCLE_NAME}" with the program's own deposit, signed by its wallet`, sig, {
      amount: CIRCLE_DEPOSIT.toString(),
      signer: "demo-2",
    });
  }
  circle = await mustPool(circleAddress, "The new circle");
  console.log(`  "${circle.name}": ${circle.savers.length} savers, ${usd(circle.totalPrincipal)} saved, prize ${usd(circle.prizePot)}, ${circle.round === 0 ? "first" : "next"} draw ${countdown(circle.nextDrawAt - Math.floor(Date.now() / 1000))}`);
  console.log(`  ${site}/c/${circle.poolId}`);
}

// ---------- f/h. draws through the live crank, then the withdrawal ----------

const CRANK_TEXT = {
  start_draw: (t, d) => `Live crank (GET ${t.crankPath}): the relayer runs start_draw for draw #${d.round} of ${t.label}, freezing the savers' weights`,
  draw: (t, d) => `Live crank (GET ${t.crankPath}): the relayer runs draw #${d.round} of ${t.label}, which reads blocks A and B and pays the winner`,
  postponed: (t) => `Live crank (GET ${t.crankPath}): start_draw postponed ${t.label}'s draw by one interval (all of its money was new)`,
  rearm_draw: (t) => `Live crank (GET ${t.crankPath}): the draw window of ${t.label} passed, so the relayer re-armed it`,
  sponsored: (t) => `Live crank (GET ${t.crankPath}): the site's devnet sponsor prize added to ${t.label}`,
};

function describeCrank(res) {
  const d = res.data;
  if (!res.ok) return `HTTP ${res.status} ${d.code ?? ""} ${d.error ?? JSON.stringify(d)}`.replace(/\s+/g, " ");
  let text = String(d.action ?? "?");
  if (d.message) text += ` (${d.message})`;
  if (d.signature) text += ` ${d.signature}`;
  if (d.sponsored) text += ` [+${usd(d.sponsored)} sponsor prize for the next draw]`;
  return text;
}

function rememberCrank(t, res) {
  const d = res.data;
  if (!res.ok || !d.signature || !CRANK_TEXT[d.action]) return;
  const key = d.round !== undefined ? `crank:${t.key}:${d.action}:r${d.round}` : `crank:${t.key}:${d.action}:${Date.now()}`;
  if (done(key)) return;
  record(key, CRANK_TEXT[d.action](t, d), d.signature, { signer: "relayer (through the live crank)", ...(d.sponsored ? { sponsored: String(d.sponsored) } : {}) });
}

function statusLine(pool, now) {
  const when = pool.status === "drawing" ? `drawing (target slot ${pool.targetSlot})` : `open, next draw ${countdown(pool.nextDrawAt - now)}`;
  return `round ${pool.round}, ${when}, prize ${usd(pool.prizePot)}, ${usd(pool.totalPrincipal)} saved by ${pool.savers.length}`;
}

async function withdrawAfterDraw() {
  const key = "featured:withdraw:demo-1";
  if (done(key)) return;
  const d1 = demos[0];
  const pool = await fetchPool(featuredAddress);
  if (!pool || pool.round < 1) return;
  if (pool.status !== "open") {
    console.log("  withdrawal waits: a draw is running in the featured circle");
    return;
  }
  const saver = pool.savers.find((s) => s.owner === d1.pk.toBase58());
  if (!saver) {
    note("demo-1 is not saving in the featured circle, so there is nothing to withdraw");
    state.txs[key] = { what: "skipped: demo-1 has no savings in the featured circle", signature: null, at: new Date().toISOString() };
    saveState();
    return;
  }
  const rest = saver.balance - WITHDRAW_AMOUNT;
  if (rest < ZERO || (rest > ZERO && rest < USDC)) throw new Error(`demo-1 has ${usd(saver.balance)}; withdrawing ${usd(WITHDRAW_AMOUNT)} would leave less than $1.`);
  try {
    const sig = await send("demo-1 withdraws", [await withdrawIx(d1.pk, d1.pk, pool, WITHDRAW_AMOUNT)], [d1.kp]);
    record(key, `demo-1 withdraws ${usd(WITHDRAW_AMOUNT)} from LuckySave Global to its own token account (withdraw, signed by demo-1; ${usd(rest)} stays saved)`, sig, {
      amount: WITHDRAW_AMOUNT.toString(),
      balanceBefore: saver.balance.toString(),
      signer: "demo-1",
    });
  } catch (err) {
    if (programError(err) === "DrawInProgress") {
      console.log("  withdrawal waits: a draw started meanwhile");
      return;
    }
    throw err;
  }
}

async function phaseDraws() {
  section("f/h. Draws through the live crank only, then demo-1's withdrawal");
  const targets = [{ key: "featured", label: "LuckySave Global", address: featuredAddress, crankPath: "/api/crank" }];
  if (circle) {
    targets.push({ key: "circle", label: CIRCLE_NAME, address: new PublicKey(circle.address), crankPath: `/api/crank?pool=${circle.poolId}` });
  }
  for (const t of targets) {
    t.pool = await mustPool(t.address, t.label);
    t.done = t.pool.round >= 1;
  }
  if (targets.every((t) => t.done)) {
    await withdrawAfterDraw();
    if (done("featured:withdraw:demo-1")) {
      console.log("  every circle already has a completed draw, and the withdrawal is done");
      return;
    }
  }
  const started = Date.now();
  const deadline = started + waitMinutes * 60_000;
  for (;;) {
    for (const t of targets) {
      if (t.done) continue;
      const res = await http("GET", t.crankPath);
      t.crank = describeCrank(res);
      rememberCrank(t, res);
    }
    const now = Math.floor(Date.now() / 1000);
    for (const t of targets) {
      t.pool = await mustPool(t.address, t.label);
      const wasDone = t.done;
      t.done = t.pool.round >= 1;
      console.log(`  [${clock()}] ${t.label.padEnd(17)} ${statusLine(t.pool, now)}${t.crank ? ` | crank: ${t.crank}` : ""}`);
      if (t.done && !wasDone) console.log(`  [${clock()}] ${t.label}: draw #1 is done. Winner ${t.pool.lastWinner}, prize ${usd(t.pool.lastPrize)}`);
      t.crank = null;
    }
    if (targets[0].done) await withdrawAfterDraw();
    if (targets.every((t) => t.done) && done("featured:withdraw:demo-1")) break;
    if (Date.now() + CRANK_EVERY_MS > deadline) {
      const missing = targets.filter((t) => !t.done).map((t) => t.label);
      note(`stopped waiting after ${waitMinutes} minutes${missing.length ? `; no completed draw yet in ${missing.join(" and ")}` : ""}`);
      break;
    }
    await sleep(CRANK_EVERY_MS);
  }
  console.log(`  the crank loop ran for ${Math.round((Date.now() - started) / 60_000)} minutes`);
}

// ---------- g. verification ----------

function toDrawView(address, raw) {
  return {
    address: address.toBase58(),
    pool: raw.pool.toBase58(),
    round: Number(raw.round.toString()),
    targetSlot: big(raw.targetSlot),
    hashSlotA: big(raw.hashSlotA),
    slotHashA: Uint8Array.from(raw.slotHashA),
    hashSlotB: big(raw.hashSlotB),
    slotHashB: Uint8Array.from(raw.slotHashB),
    random: Uint8Array.from(raw.random),
    snapshotTotal: big(raw.snapshotTotal),
    ticket: big(raw.ticket),
    winnerIndex: Number(raw.winnerIndex.toString()),
    winner: raw.winner.toBase58(),
    prize: big(raw.prize),
    drawnAt: Number(raw.drawnAt.toString()),
    savers: raw.savers.map((s) => ({ owner: s.owner.toBase58(), balance: big(s.balance) })),
  };
}

async function slotLeader(slot) {
  try {
    const [leader] = await connection.getSlotLeaders(Number(slot), 1);
    return leader ? leader.toBase58() : null;
  } catch {
    return null;
  }
}

async function phaseVerify() {
  section("g. Verifying every completed draw with the app's own lib/verifyDraw.ts");
  const list = [{ key: "featured", label: "LuckySave Global", address: featuredAddress, page: (r) => `/draws/${r}` }];
  if (circle) list.push({ key: "circle", label: CIRCLE_NAME, address: new PublicKey(circle.address), page: (r) => `/c/${circle.poolId}/draws/${r}` });
  const results = [];
  for (const t of list) {
    const pool = await mustPool(t.address, t.label);
    if (pool.round === 0) console.log(`  ${t.label}: no completed draw yet`);
    for (let round = 1; round <= pool.round; round++) {
      const address = pda.findDrawRecordPda(programId, t.address, round);
      const raw = await program.account.drawRecord.fetchNullable(address, "confirmed");
      if (!raw) {
        console.log(`  ${t.label} draw #${round}: no DrawRecord at ${address.toBase58()}`);
        continue;
      }
      const draw = toDrawView(address, raw);
      // Exactly the inputs components/VerifyPanel.tsx gives it.
      const result = verifyLib.verifyDraw({
        slotHashA: draw.slotHashA,
        slotHashB: draw.slotHashB,
        pool: draw.pool,
        round: draw.round,
        snapshotTotal: draw.snapshotTotal,
        savers: draw.savers,
        targetSlot: draw.targetSlot,
        hashSlotA: draw.hashSlotA,
        hashSlotB: draw.hashSlotB,
        random: draw.random,
        ticket: draw.ticket,
        winnerIndex: draw.winnerIndex,
        winner: draw.winner,
      });
      const summary = guidanceLib.verifySummary(result);
      // The transaction that created the DrawRecord: its oldest signature (lib/program.ts findDrawSignature).
      const sigs = await connection.getSignaturesForAddress(address, { limit: 10 }, "confirmed");
      const drawSignature = sigs.length ? sigs[sigs.length - 1].signature : null;
      const producers = { a: await slotLeader(draw.hashSlotA), b: await slotLeader(draw.hashSlotB) };
      const verdict = verifyLib.producerVerdict(result.slots, producers);
      const pagePath = t.page(round);
      const status = await pageStatus(pagePath);
      const row = {
        circle: t.key,
        label: t.label,
        round,
        drawRecord: address.toBase58(),
        drawSignature,
        winner: draw.winner,
        winnerIndex: draw.winnerIndex,
        prize: draw.prize.toString(),
        ticket: draw.ticket.toString(),
        snapshotTotal: draw.snapshotTotal.toString(),
        savers: draw.savers.map((s) => ({ owner: s.owner, weight: s.balance.toString() })),
        targetSlot: draw.targetSlot.toString(),
        hashSlotA: draw.hashSlotA.toString(),
        hashSlotB: draw.hashSlotB.toString(),
        drawnAt: new Date(draw.drawnAt * 1000).toISOString(),
        verified: summary.ok,
        checks: summary.checks.map((c) => c.label),
        problems: result.problems,
        randomMatches: result.random.matches,
        slotsFollowRule: result.slots.followRule,
        producerVerdict: verdict,
        page: `${site}${pagePath}`,
        pageStatus: status,
      };
      results.push(row);
      console.log(`  ${t.label} draw #${round}: ${summary.ok ? "VERIFIED" : "NOT VERIFIED"} (${row.checks.join(", ")}; random ${result.random.matches ? "matches" : "differs"}; blocks ${result.slots.followRule ? "follow" : "break"} the rule)`);
      console.log(`    winner ${draw.winner} (saver #${draw.winnerIndex}), prize ${usd(draw.prize)}, ticket ${draw.ticket} of ${draw.snapshotTotal}`);
      console.log(`    blocks A ${draw.hashSlotA} and B ${draw.hashSlotB}: ${verdict}`);
      if (result.problems.length) console.log(`    problems: ${result.problems.join(" ")}`);
      if (drawSignature) console.log(`    draw tx ${explorerTx(drawSignature)}`);
      console.log(`    page ${row.page} -> HTTP ${status}`);
    }
  }
  const pages = { "/winners": await pageStatus("/winners"), "/draws": await pageStatus("/draws") };
  if (circle) pages[`/c/${circle.poolId}`] = await pageStatus(`/c/${circle.poolId}`);
  for (const [path, status] of Object.entries(pages)) console.log(`  page ${site}${path} -> HTTP ${status}`);
  state.draws = results;
  state.pages = pages;
  saveState();
}

// ---------- summary ----------

function printSummary() {
  section("Summary (public data only)");
  console.log("  Demo wallets (builder-run, not real users):");
  for (const d of demos) console.log(`    ${d.name}  ${d.pk.toBase58()}`);
  if (state.circle) console.log(`  Circle "${state.circle.name}": id ${state.circle.poolId}, ${site}/c/${state.circle.poolId}`);
  console.log("  Transactions:");
  for (const [key, tx] of Object.entries(state.txs)) {
    if (!tx.signature) continue;
    console.log(`    ${key}\n      ${tx.what}\n      ${explorerTx(tx.signature)}`);
  }
  for (const d of state.draws ?? []) {
    console.log(`  Draw #${d.round} of ${d.label}: verified ${d.verified ? "yes" : "no"}, winner ${d.winner}, prize ${usd(d.prize)}`);
    if (d.drawSignature) console.log(`    ${explorerTx(d.drawSignature)}`);
    console.log(`    ${d.page} (HTTP ${d.pageStatus})`);
  }
  const featuredDraw = (state.draws ?? []).find((d) => d.circle === "featured" && d.round === 1);
  console.log("  README placeholders:");
  console.log(`    {{DEPOSIT_TX}}  ${state.txs["featured:sweep:demo-2"]?.signature ?? "(not yet)"}  (the deposit-box sweep)`);
  console.log(`    {{DRAW_TX}}     ${featuredDraw?.drawSignature ?? "(not yet)"}  (the featured circle's draw #1)`);
  console.log(`    {{WITHDRAW_TX}} ${state.txs["featured:withdraw:demo-1"]?.signature ?? "(not yet)"}`);
  console.log(`  Main wallet spent: ${sol(BigInt(state.mainSpent.lamports))} SOL and ${usd(state.mainSpent.usdc)} of test USDC (by this script, all runs)`);
  if (state.notes.length) {
    console.log("  Notes:");
    for (const n of state.notes) console.log(`    - ${n}`);
  }
  console.log(`  Progress file: ${statePath}`);
}

// ---------- main ----------

async function main() {
  console.log("LuckySave: seed demo activity on the live devnet site");
  const genesis = await connection.getGenesisHash().catch((err) => fail(`Can't reach ${rpcUrl}: ${err.message}`));
  if (genesis !== DEVNET_GENESIS) fail(`${rpcUrl} is not Solana devnet (genesis ${genesis}). This script only runs on devnet.`);

  const cfg = await http("GET", "/api/config");
  if (!cfg.ok || cfg.data.ok !== true || cfg.data.mock !== false || cfg.data.cluster !== "devnet") {
    fail(`${site}/api/config is not a live devnet deployment: HTTP ${cfg.status} ${JSON.stringify(cfg.data)}`);
  }
  programId = new PublicKey(cfg.data.programId);
  relayer = cfg.data.relayer ? new PublicKey(cfg.data.relayer) : null;
  featuredId = BigInt(cfg.data.featuredPoolId);
  featuredAddress = pda.findPoolPda(programId, featuredId);
  if (featuredAddress.toBase58() !== cfg.data.featuredPool) fail("The site's featured circle address does not match its id.");
  program = new Program({ ...idl, address: programId.toBase58() }, new AnchorProvider(connection, readOnlyWallet, { commitment: "confirmed" }));

  if (!existsSync(mainPath)) fail(`No main wallet at ${mainPath}.`);
  mainWallet = readKeypair(mainPath, "The main wallet");
  [poolRent, tokenRent] = (
    await Promise.all([
      connection.getMinimumBalanceForRentExemption(POOL_ACCOUNT_SPACE),
      connection.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SPACE),
    ])
  ).map(BigInt);

  const featured = await mustPool(featuredAddress, "The featured circle");
  mint = featured.mint;
  if (mint.toBase58() !== cfg.data.usdcMint) fail(`The featured circle's mint ${mint.toBase58()} is not the site's ${cfg.data.usdcMint}.`);
  state.site = site;
  state.programId = programId.toBase58();
  state.featured = { poolId: featuredId.toString(), address: featuredAddress.toBase58(), name: featured.name };
  state.main = mainWallet.publicKey.toBase58();
  saveState();

  const [mainLamports, mainUsdc] = await Promise.all([connection.getBalance(mainWallet.publicKey, "confirmed"), usdcOf(mainWallet.publicKey)]);
  console.log(`  Site      ${site} (devnet, program ${programId.toBase58()})`);
  console.log(`  Featured  "${featured.name}" ${featuredId} (${featuredAddress.toBase58()}): ${statusLine(featured, Math.floor(Date.now() / 1000))}`);
  console.log(`  Relayer   ${relayer?.toBase58() ?? "none"}`);
  console.log(`  Main      ${mainWallet.publicKey.toBase58()}: ${sol(mainLamports)} SOL, ${usd(mainUsdc)}; spent so far by this script ${sol(BigInt(state.mainSpent.lamports))} SOL and ${usd(state.mainSpent.usdc)}`);

  const steps = [
    ["wallets", async () => phaseWallets()],
    ["funding", async () => phaseFunding(featured)],
    ["featured", phaseFeatured],
    ["circle", phaseCircle],
    ["draws", async () => (opt["no-wait"] ? console.log("\n== f/h. Skipped (--no-wait)") : phaseDraws())],
    ["verify", phaseVerify],
  ];
  for (const [name, run] of steps) {
    try {
      await run();
    } catch (err) {
      for (const line of (err?.logs ?? []).filter((l) => /Error|failed|Program log/.test(l))) console.error(`    ${line}`);
      note(`step "${name}" failed: ${err?.message ?? err}`);
      if (name === "wallets" || name === "funding") break;
    }
    if (stopAfter === name) {
      console.log(`\nStopped after "${name}" (--stop-after).`);
      break;
    }
  }
  if (!circle && state.circle?.poolId) circle = await fetchPool(pda.findPoolPda(programId, BigInt(state.circle.poolId))).catch(() => null);
  printSummary();
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    for (const line of err?.logs ?? []) console.error(`  ${line}`);
    fail(err?.message ?? String(err));
  });
