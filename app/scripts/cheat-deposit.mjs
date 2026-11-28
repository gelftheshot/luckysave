#!/usr/bin/env node
// The video's cheat attempt (docs/VIDEO-SCRIPT.md, 1:31): try to add money to a draw that is already frozen.
//
//   node scripts/cheat-deposit.mjs --keypair <saver wallet .json> [--amount 1] [--pool-id <u64>] [--land]
//
// It watches the circle every 200 ms until a draw starts (status Drawing), then at once sends the program's own
// `deposit` instruction, signed by the wallet, the way a saver sneaking money into a frozen draw would. The app's
// buttons are disabled during a draw, so this goes straight to the program, which answers DrawInProgress; the script
// prints that error from the program's logs. The Drawing window is short (about 7 to 15 seconds), so start the script
// before the draw and keep the live page open (it starts and finishes the draw).
//
//   --keypair p    the wallet that tries to deposit (a solana-keygen JSON file). It needs a little devnet SOL and a
//                  token account for the circle's USDC (any balance: the program checks the draw first).
//   --amount 1     USDC to try to deposit (default 1, the minimum)
//   --pool-id n    the circle (default NEXT_PUBLIC_POOL_ID, the featured circle)
//   --land         skip the RPC's simulation, so the failed transaction is recorded on chain and can be shown in
//                  Solana Explorer (costs the 0.000005 SOL fee). Without it nothing lands and nothing is paid.
//   --timeout s    give up after this many seconds of waiting (default 900)
//   --env-file f   settings file (default: .env.local next to package.json, if present)
//   --rpc, --program-id   override NEXT_PUBLIC_RPC_URL and NEXT_PUBLIC_PROGRAM_ID
//
// It prints public keys only, never a secret.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import anchor from "@anchor-lang/core";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";

const { AnchorProvider, BN, Program, Wallet } = anchor;

const APP_DIR = fileURLToPath(new URL("..", import.meta.url));
const IDL_PATH = fileURLToPath(new URL("../lib/idl/luckysave.json", import.meta.url));
const DEVNET_RPC = "https://api.devnet.solana.com";

function fail(message) {
  console.error(`\nError: ${message}`);
  process.exit(1);
}

let args;
try {
  args = parseArgs({
    options: {
      keypair: { type: "string" },
      amount: { type: "string", default: "1" },
      "pool-id": { type: "string" },
      land: { type: "boolean", default: false },
      timeout: { type: "string", default: "900" },
      "env-file": { type: "string" },
      rpc: { type: "string" },
      "program-id": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
} catch (err) {
  fail(`${err.message}\nRun with --help for usage.`);
}
const { values: opt } = args;

if (opt.help || !opt.keypair) {
  const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1);
  console.log(lines.slice(0, lines.findIndex((l) => !l.startsWith("//"))).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(opt.help ? 0 : 1);
}

const envFile = opt["env-file"] ? resolve(opt["env-file"]) : resolve(APP_DIR, ".env.local");
if (opt["env-file"] && !existsSync(envFile)) fail(`No env file at ${envFile}.`);
if (existsSync(envFile)) process.loadEnvFile(envFile);
const env = (name) => process.env[name]?.trim() || undefined;

const amountMatch = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(opt.amount.trim());
if (!amountMatch) fail("--amount must be a USDC amount like 1 or 2.5.");
const amount = BigInt(amountMatch[1]) * BigInt(1_000_000) + BigInt((amountMatch[2] ?? "").padEnd(6, "0"));
const timeoutMs = Math.max(10, Number(opt.timeout) || 900) * 1000;

const rawPoolId = opt["pool-id"] ?? env("NEXT_PUBLIC_POOL_ID");
if (!rawPoolId || !/^\d{1,20}$/.test(rawPoolId)) fail("Pass --pool-id, or set NEXT_PUBLIC_POOL_ID.");
const poolId = BigInt(rawPoolId);

const keypairPath = resolve(opt.keypair);
if (!existsSync(keypairPath)) fail(`No keypair at ${keypairPath}.`);
let wallet;
try {
  wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(keypairPath, "utf8"))));
} catch {
  fail(`${keypairPath} is not a JSON array of 64 numbers (the format solana-keygen writes).`);
}

const idl = JSON.parse(readFileSync(IDL_PATH, "utf8"));
const rpcUrl = opt.rpc ?? env("NEXT_PUBLIC_RPC_URL") ?? DEVNET_RPC;
const programId = new PublicKey(opt["program-id"] ?? env("NEXT_PUBLIC_PROGRAM_ID") ?? idl.address);
const connection = new Connection(rpcUrl, "processed");
const program = new Program({ ...idl, address: programId.toBase58() }, new AnchorProvider(connection, new Wallet(wallet), { commitment: "processed" }));

const idBytes = Buffer.alloc(8);
idBytes.writeBigUInt64LE(poolId);
const pool = PublicKey.findProgramAddressSync([Buffer.from("pool"), idBytes], programId)[0];
const cluster = /devnet/.test(rpcUrl) ? "?cluster=devnet" : "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const statusOf = (state) => Object.keys(state.status ?? {})[0]?.toLowerCase() ?? "unknown";

async function readPool() {
  const info = await connection.getAccountInfo(pool, "processed");
  if (!info) return null;
  return program.coder.accounts.decode("pool", info.data);
}

/** The program's own error lines from a failed transaction's logs. */
function programErrorLines(logs) {
  return (logs ?? []).filter((l) => /Error Code|Error Message|custom program error|failed/i.test(l));
}

async function main() {
  const state = await readPool().catch((err) => fail(`Can't read circle ${poolId} on ${rpcUrl}: ${err.message}`));
  if (!state) fail(`Circle ${poolId} (${pool.toBase58()}) doesn't exist on ${rpcUrl}.`);
  const mint = state.mint;
  const ownerTokenAccount = getAssociatedTokenAddressSync(mint, wallet.publicKey);
  if (!(await connection.getAccountInfo(ownerTokenAccount, "confirmed"))) {
    fail(`The wallet has no token account for ${mint.toBase58()} yet. Get test dollars for it in the app first.`);
  }

  // Built once: nothing in it changes while we wait.
  const ix = await program.methods
    .deposit(new BN(amount.toString()))
    .accountsPartial({ owner: wallet.publicKey, pool, mint, vault: state.vault, ownerTokenAccount, tokenProgram: TOKEN_PROGRAM_ID })
    .instruction();

  console.log("LuckySave: deposit during a draw (expected to fail)");
  console.log(`  Circle   ${JSON.stringify(state.name)} #${poolId} (${pool.toBase58()})`);
  console.log(`  Wallet   ${wallet.publicKey.toBase58()}`);
  console.log(`  Amount   ${opt.amount} USDC${opt.land ? " (--land: the failed transaction is recorded on chain)" : ""}`);

  let { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  let blockhashAt = Date.now();
  const deadline = Date.now() + timeoutMs;
  let lastNote = 0;

  for (;;) {
    if (Date.now() > deadline) fail("No draw started before the timeout. Run it again just before the next draw.");
    const now = await readPool().catch(() => null);
    if (now && statusOf(now) === "drawing") break;
    if (Date.now() - blockhashAt > 20_000) {
      ({ blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed"));
      blockhashAt = Date.now();
    }
    if (now && Date.now() - lastNote > 10_000) {
      const left = Number(now.nextDrawAt.toString()) - Math.floor(Date.now() / 1000);
      console.log(`  Waiting: the circle is open; the next draw ${left > 0 ? `opens in ${left}s` : "is due (keep the live page open)"}...`);
      lastNote = Date.now();
    }
    await sleep(200);
  }

  console.log("\nThe draw has started: the savings are frozen. Sending a deposit now...");
  const tx = new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight }).add(ix);
  tx.sign(wallet);

  if (!opt.land) {
    try {
      await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "processed" });
    } catch (err) {
      const logs = err?.logs ?? (typeof err?.getLogs === "function" ? await err.getLogs(connection).catch(() => []) : []);
      const lines = programErrorLines(logs);
      console.log(lines.length ? "\nThe program refused it:" : "\nThe transaction failed before the program ran (check the wallet's SOL):");
      for (const line of lines.length ? lines : [err?.message ?? String(err)]) console.log(`  ${line}`);
      if (lines.some((l) => /DrawInProgress/.test(l))) console.log("\nDrawInProgress: nobody can add money to a draw once it is frozen.");
      return;
    }
    console.log("\nThe deposit went through: the draw had already finished when it arrived. It is your own savings; run the script again for the next draw.");
    return;
  }

  const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  console.log(`  Sent: https://explorer.solana.com/tx/${signature}${cluster}`);
  const result = await connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  if (!result.value.err) {
    console.log("\nThe deposit went through: the draw had already finished when it landed. It is your own savings; run the script again for the next draw.");
    return;
  }
  const landed = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const lines = programErrorLines(landed?.meta?.logMessages);
  console.log("\nThe program refused it (the failed transaction is on chain):");
  for (const line of lines.length ? lines : [JSON.stringify(result.value.err)]) console.log(`  ${line}`);
  if (lines.some((l) => /DrawInProgress/.test(l))) console.log("\nDrawInProgress: nobody can add money to a draw once it is frozen.");
}

main().catch((err) => {
  console.error(err?.logs ? err.logs.join("\n") : "");
  fail(err?.message ?? String(err));
});
