#!/usr/bin/env node
// Creates LuckySave's featured prize circle (docs/SPEC.md `initialize_pool`), and optionally funds its
// first prize (`fund_prize`), with your Solana CLI wallet as the circle's authority. See docs/OPERATIONS.md.
//
//   node scripts/init-pool.mjs <interval> [--prize <usdc>] [options]
//
//   interval      how often the draw runs: 2m, 1h, 1d, 1w, or seconds (60 to 2592000)
//   --prize 5     fund a 5 USDC starting prize from the authority's USDC account
//   --name "..."  circle name (default "LuckySave Global"; 1 to 32 bytes of UTF-8)
//   --keypair p   authority keypair file (default ~/.config/solana/id.json)
//   --relayer k   relayer PUBLIC key (default: derived from RELAYER_SECRET_KEY)
//   --pool-id n   use this u64 id instead of a random one
//   --env-file f  load settings from this file (default: .env.local next to package.json, if present)
//   --rpc, --program-id, --mint   override NEXT_PUBLIC_RPC_URL, NEXT_PUBLIC_PROGRAM_ID, NEXT_PUBLIC_USDC_MINT
//   --new         create a circle even though NEXT_PUBLIC_POOL_ID already points to one
//   --dry-run     check and simulate everything, but send nothing
//
// It prints the pool id and address to put in NEXT_PUBLIC_POOL_ID. It never prints secret keys.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import anchor from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, getMint, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction } from "@solana/web3.js";

const { AnchorProvider, BN, Program, Wallet } = anchor;

const APP_DIR = fileURLToPath(new URL("..", import.meta.url));
const IDL_PATH = fileURLToPath(new URL("../lib/idl/luckysave.json", import.meta.url));
const DEVNET_RPC = "https://api.devnet.solana.com";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const U64_MAX = BigInt("18446744073709551615");
const POOL_ACCOUNT_SPACE = 3958; // 8 + Pool::INIT_SPACE
const TOKEN_ACCOUNT_SPACE = 165;

function fail(message) {
  console.error(`\nError: ${message}`);
  process.exit(1);
}

// ---------- arguments ----------

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      prize: { type: "string" },
      name: { type: "string", default: "LuckySave Global" },
      keypair: { type: "string" },
      relayer: { type: "string" },
      "pool-id": { type: "string" },
      "env-file": { type: "string" },
      rpc: { type: "string" },
      "program-id": { type: "string" },
      mint: { type: "string" },
      new: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
} catch (err) {
  fail(`${err.message}\nRun with --help for usage.`);
}
const { values: opt, positionals } = args;

if (opt.help || positionals.length === 0) {
  const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1);
  const usage = lines
    .slice(0, lines.findIndex((l) => !l.startsWith("//")))
    .map((l) => l.replace(/^\/\/ ?/, ""))
    .join("\n");
  console.log(usage);
  process.exit(opt.help ? 0 : 1);
}

// Settings: --env-file, else app/.env.local when present. Values already in the environment win.
const envFile = opt["env-file"] ? resolve(opt["env-file"]) : resolve(APP_DIR, ".env.local");
if (opt["env-file"] && !existsSync(envFile)) fail(`No env file at ${envFile}.`);
if (existsSync(envFile)) process.loadEnvFile(envFile);
const env = (name) => process.env[name]?.trim() || undefined;

function parseInterval(raw) {
  const m = /^(\d+)\s*(s|m|h|d|w)?$/i.exec(String(raw).trim());
  if (!m) return null;
  const unit = { s: 1, m: 60, h: 3_600, d: 86_400, w: 604_800 }[(m[2] ?? "s").toLowerCase()];
  return Number(m[1]) * unit;
}

function parseUsdc(raw) {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(String(raw).trim().replace(/^\$/, ""));
  if (!m) return null;
  return BigInt(m[1]) * BigInt(1_000_000) + BigInt((m[2] ?? "").padEnd(6, "0"));
}

function pubkey(raw, what) {
  try {
    return new PublicKey(String(raw).trim());
  } catch {
    fail(`${what} is not a valid Solana address: ${raw}`);
  }
}

function keypairFromJson(text, what) {
  let bytes;
  try {
    bytes = JSON.parse(text);
  } catch {
    fail(`${what} is not a JSON array of 64 numbers (the format solana-keygen writes).`);
  }
  if (!Array.isArray(bytes) || bytes.length !== 64 || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) {
    fail(`${what} is not a JSON array of 64 numbers (the format solana-keygen writes).`);
  }
  return Keypair.fromSecretKey(Uint8Array.from(bytes));
}

const interval = parseInterval(positionals[0]);
if (interval === null || interval < 60 || interval > 2_592_000) {
  fail(`The interval must be 2m, 1h, 1d, 1w or a number of seconds from 60 to 2592000 (got "${positionals[0]}").`);
}

const prize = opt.prize === undefined ? BigInt(0) : parseUsdc(opt.prize);
if (prize === null || (opt.prize !== undefined && prize === BigInt(0))) fail(`--prize must be a USDC amount above 0, like 5 or 2.5.`);

// Same rule as the program: trim Unicode White_Space at both ends, then 1 to 32 bytes of UTF-8.
const name = opt.name.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
const nameBytes = Buffer.byteLength(name, "utf8");
if (nameBytes < 1 || nameBytes > 32) fail(`The name must be 1 to 32 bytes of UTF-8 after trimming (got ${nameBytes}).`);

const keypairPath = resolve(opt.keypair ?? resolve(homedir(), ".config/solana/id.json"));
if (!existsSync(keypairPath)) fail(`No keypair at ${keypairPath}. Create one with solana-keygen new, or pass --keypair.`);
const authority = keypairFromJson(readFileSync(keypairPath, "utf8"), keypairPath);

let relayer;
let relayerSource;
if (opt.relayer) {
  relayer = pubkey(opt.relayer, "--relayer");
  relayerSource = "--relayer";
} else if (env("RELAYER_SECRET_KEY")) {
  relayer = keypairFromJson(env("RELAYER_SECRET_KEY"), "RELAYER_SECRET_KEY").publicKey;
  relayerSource = "public key of RELAYER_SECRET_KEY";
} else {
  fail(
    "Set RELAYER_SECRET_KEY (the server's relayer keypair, a JSON array) in the environment or in app/.env.local, " +
      "or pass --relayer <public key>. See docs/OPERATIONS.md.",
  );
}
if (relayer.equals(authority.publicKey)) {
  console.warn("Warning: the relayer is the authority's own key. Use a separate server key in production.");
}

const idl = JSON.parse(readFileSync(IDL_PATH, "utf8"));
const rpcUrl = opt.rpc ?? env("NEXT_PUBLIC_RPC_URL") ?? DEVNET_RPC;
const programId = pubkey(opt["program-id"] ?? env("NEXT_PUBLIC_PROGRAM_ID") ?? idl.address, "The program id");
const mint = pubkey(opt.mint ?? env("NEXT_PUBLIC_USDC_MINT") ?? DEVNET_USDC, "The USDC mint");

let poolId;
if (opt["pool-id"] !== undefined) {
  if (!/^\d{1,20}$/.test(opt["pool-id"]) || BigInt(opt["pool-id"]) > U64_MAX) fail("--pool-id must be a u64 (0 to 18446744073709551615).");
  poolId = BigInt(opt["pool-id"]);
}

// ---------- chain ----------

const connection = new Connection(rpcUrl, "confirmed");
const program = new Program({ ...idl, address: programId.toBase58() }, new AnchorProvider(connection, new Wallet(authority), { commitment: "confirmed" }));
const poolPda = (id) => PublicKey.findProgramAddressSync([Buffer.from("pool"), u64Le(id)], programId)[0];

function u64Le(value) {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(value);
  return out;
}

function randomPoolId() {
  for (;;) {
    const id = randomBytes(8).readBigUInt64LE(0);
    if (id !== BigInt(0)) return id;
  }
}

function explorer(kind, value) {
  const cluster = /devnet/.test(rpcUrl) ? "?cluster=devnet" : /testnet/.test(rpcUrl) ? "?cluster=testnet" : /mainnet/.test(rpcUrl) ? "" : `?cluster=custom&customUrl=${encodeURIComponent(rpcUrl)}`;
  return `https://explorer.solana.com/${kind}/${value}${cluster}`;
}

const usdc = (base) => {
  const whole = base / BigInt(1_000_000);
  const frac = (base % BigInt(1_000_000)).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};
const sol = (lamports) => (lamports / LAMPORTS_PER_SOL).toFixed(4);

async function main() {
  const programInfo = await connection.getAccountInfo(programId).catch((err) => fail(`Can't reach ${rpcUrl}: ${err.message}`));
  if (!programInfo?.executable) fail(`No program is deployed at ${programId.toBase58()} on ${rpcUrl}.`);

  let mintInfo;
  try {
    mintInfo = await getMint(connection, mint);
  } catch {
    fail(`${mint.toBase58()} is not a token mint on ${rpcUrl}. Pass --mint or set NEXT_PUBLIC_USDC_MINT.`);
  }

  // Do not quietly replace the app's featured circle.
  const featured = env("NEXT_PUBLIC_POOL_ID");
  if (featured && /^\d{1,20}$/.test(featured) && opt["pool-id"] === undefined && !opt.new) {
    const existing = await connection.getAccountInfo(poolPda(BigInt(featured)));
    if (existing) {
      let label = "";
      try {
        label = ` ("${program.coder.accounts.decode("pool", existing.data).name}")`;
      } catch {
        // an account this IDL cannot decode
      }
      fail(
        `NEXT_PUBLIC_POOL_ID=${featured} already exists${label} at ${poolPda(BigInt(featured)).toBase58()}. ` +
          "Pass --new to create another circle anyway.",
      );
    }
  }

  if (poolId === undefined) {
    poolId = randomPoolId();
    for (let i = 0; i < 5 && (await connection.getAccountInfo(poolPda(poolId))); i++) poolId = randomPoolId();
  }
  const pool = poolPda(poolId);
  if (await connection.getAccountInfo(pool)) fail(`Circle ${poolId} already exists at ${pool.toBase58()}. Pick another --pool-id.`);
  const vault = getAssociatedTokenAddressSync(mint, pool, true);
  const funderAta = getAssociatedTokenAddressSync(mint, authority.publicKey);

  const [lamports, poolRent, vaultRent] = await Promise.all([
    connection.getBalance(authority.publicKey),
    connection.getMinimumBalanceForRentExemption(POOL_ACCOUNT_SPACE),
    connection.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SPACE),
  ]);

  console.log("LuckySave: create a prize circle");
  console.log(`  RPC        ${rpcUrl}`);
  console.log(`  Program    ${programId.toBase58()}`);
  console.log(`  Authority  ${authority.publicKey.toBase58()} (${keypairPath}), ${sol(lamports)} SOL`);
  console.log(`  Relayer    ${relayer.toBase58()} (${relayerSource})`);
  console.log(`  Mint       ${mint.toBase58()} (${mintInfo.decimals} decimals)`);
  console.log(`  Name       ${JSON.stringify(name)}`);
  console.log(`  Draws      every ${positionals[0]} (${interval} seconds)`);
  console.log(`  Prize      ${prize > BigInt(0) ? `${usdc(prize)} USDC from ${funderAta.toBase58()}` : "none (fund it later with fund_prize)"}`);
  console.log(`  Pool id    ${poolId}`);
  console.log(`  Pool       ${pool.toBase58()}`);
  console.log(`  Vault      ${vault.toBase58()}`);

  if (mintInfo.decimals !== 6) console.warn("Warning: this mint does not have 6 decimals; the app shows amounts as USDC (6 decimals).");
  const needed = poolRent + vaultRent + 20_000;
  if (lamports < needed) {
    fail(`The authority needs about ${sol(needed)} SOL (rent for the circle and its vault); it has ${sol(lamports)}. Try: solana airdrop 1 ${authority.publicKey.toBase58()} --url devnet`);
  }
  if (prize > BigInt(0)) {
    const held = await connection.getTokenAccountBalance(funderAta).then((r) => BigInt(r.value.amount)).catch(() => BigInt(0));
    if (held < prize) fail(`The authority's token account holds ${usdc(held)} of this mint, less than the ${usdc(prize)} prize.`);
  }

  const ixs = [
    await program.methods
      .initializePool(new BN(poolId.toString()), name, new BN(interval), relayer)
      .accountsPartial({
        authority: authority.publicKey,
        pool,
        mint,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction(),
  ];
  if (prize > BigInt(0)) {
    ixs.push(
      await program.methods
        .fundPrize(new BN(prize.toString()))
        .accountsPartial({ funder: authority.publicKey, pool, mint, vault, funderTokenAccount: funderAta, tokenProgram: TOKEN_PROGRAM_ID })
        .instruction(),
    );
  }

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: authority.publicKey, blockhash, lastValidBlockHeight }).add(...ixs);

  // Simulate first, and check that the program built the circle this IDL describes. An older
  // program build would read the new arguments differently, so never send to one.
  process.stdout.write("Simulating... ");
  const sim = await connection.simulateTransaction(tx, [authority], [pool]);
  if (sim.value.err) {
    console.log("failed");
    console.error((sim.value.logs ?? []).join("\n"));
    fail(`The simulation failed: ${JSON.stringify(sim.value.err)}. Nothing was sent.`);
  }
  let created;
  try {
    const data = sim.value.accounts?.[0]?.data;
    created = program.coder.accounts.decode("pool", Buffer.from(data[0], "base64"));
  } catch {
    created = null;
  }
  const matches =
    created &&
    created.name === name &&
    created.poolId.toString() === poolId.toString() &&
    created.relayer.equals(relayer) &&
    created.creator.equals(authority.publicKey) &&
    created.drawIntervalSecs.toString() === String(interval) &&
    created.prizePot.toString() === prize.toString();
  if (!matches) {
    console.log("unexpected result");
    fail(
      `The program at ${programId.toBase58()} did not create the circle this app's IDL describes, so it is probably an ` +
        "older build. Deploy the current build first (see docs/OPERATIONS.md). Nothing was sent.",
    );
  }
  console.log("ok");

  if (opt["dry-run"]) {
    console.log("\nDry run: nothing was sent.");
    return;
  }

  process.stdout.write("Sending... ");
  const signature = await sendAndConfirmTransaction(connection, tx, [authority], { commitment: "confirmed" });
  console.log("confirmed");
  console.log(`  ${explorer("tx", signature)}`);

  const onChain = await program.account.pool.fetch(pool);
  console.log(`\nCreated ${JSON.stringify(onChain.name)}: circle ${poolId}`);
  console.log(`  Pool id       ${poolId}`);
  console.log(`  Pool address  ${pool.toBase58()}`);
  console.log(`  Prize pot     ${usdc(BigInt(onChain.prizePot.toString()))} USDC`);
  console.log(`  First draw    ${new Date(Number(onChain.nextDrawAt.toString()) * 1000).toISOString()}`);
  console.log("\nSet these in app/.env.local and in Vercel (Settings > Environment Variables), then redeploy:");
  console.log(`  NEXT_PUBLIC_POOL_ID=${poolId}`);
  console.log(`  NEXT_PUBLIC_PROGRAM_ID=${programId.toBase58()}`);
  console.log(`  NEXT_PUBLIC_USDC_MINT=${mint.toBase58()}`);
}

main().catch((err) => {
  console.error(err?.logs ? err.logs.join("\n") : "");
  fail(err?.message ?? String(err));
});
