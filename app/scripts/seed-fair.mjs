#!/usr/bin/env node
// Seeds a Fair Grants demo on devnet once the program upgrade with Fair Grants is deployed
// (docs/SPEC.md "Fair Grants"). Two modes:
//
//   node scripts/seed-fair.mjs <keypair.json> [options]
//       Creates "3 study grants of $2" (devnet test dollars) with your wallet as the organizer, funds the grant
//       vault from your wallet's USDC, and enters about 10 demo applicants (fresh keypairs that sign their own
//       entry, co-signed by the draw's relayer as the program requires; your wallet pays the fees). Prints the
//       draw's address and every signature.
//       Every step is re-runnable: run it again with --draw-id <id> (printed at the end) or --draw <address>,
//       and it skips what is already done: an existing draw is not created again, the vault is only topped up
//       to every grant, and only the missing applicants are entered (up to --applicants in total).
//
//   node scripts/seed-fair.mjs <keypair.json> --crank --draw <address>
//       Drives a draw to the end: waits for the deadline, locks the applicant list (commit_fair_draw, which
//       offers only the grants the vault can pay), waits for the two blocks, picks the recipients
//       (reveal_fair_draw, or rearm_fair_draw when the window passed) and pays every recipient not paid yet
//       (pay_fair_winner). All of these are permissionless; your wallet pays the fees. Re-runnable: it reads
//       the draw's state first and continues from there.
//
// Options:
//   --grants 3          number of grants (1 to 20)
//   --amount 2          USDC per grant (0 = places only, nothing is funded or paid)
//   --applicants 10     demo applicants the draw should have in total (0 to 200)
//   --closes-in 10m     deadline from now: 90s, 10m, 2h, 1d
//   --name "..."        grant name (default "Study grants"; 1 to 32 bytes of UTF-8)
//   --criteria "..."    who can apply (at most 200 bytes of UTF-8)
//   --relayer k         the relayer PUBLIC key stored in a new draw: it must co-sign every entry
//                       (default: LuckySave's relayer, so the site can serve the draw)
//   --relayer-keypair p the relayer's keypair file, used only to co-sign the demo applicants' entries
//                       (default ~/.config/solana/luckysave-relayer.json; only its public key is ever printed)
//   --draw-id n         use this u64 id instead of a random one (an existing draw with it is resumed)
//   --draw <address>    resume this draw (create mode), or the draw to crank (--crank)
//   --rpc, --program-id, --mint   override the devnet RPC, the program id and the USDC mint
//   --dry-run           check and simulate, but send nothing
//
// It never prints or stores secret keys: the demo applicants' keys exist only in memory (they never need to
// sign again: payments go to their token accounts, created by whoever pays), and of the keypair files it
// prints only public keys.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import anchor from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  sendAndConfirmTransaction,
  SystemProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
  Transaction,
} from "@solana/web3.js";

const { AnchorProvider, BN, Program, Wallet } = anchor;

const IDL_PATH = fileURLToPath(new URL("../lib/idl/luckysave.json", import.meta.url));
const DEVNET_RPC = "https://api.devnet.solana.com";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const LUCKYSAVE_RELAYER = "8bJhUKeM5hR8LbcnbYHpLWK2HR46jAJpE2NgPHRiet68";
const DEFAULT_RELAYER_KEYPAIR = join(homedir(), ".config", "solana", "luckysave-relayer.json");
const U64_MAX = BigInt("18446744073709551615");
const LEADER_GAP_SLOTS = BigInt(8);
const ENTER_BATCH = 4;
const PAY_BATCH = 4;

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
      grants: { type: "string", default: "3" },
      amount: { type: "string", default: "2" },
      applicants: { type: "string", default: "10" },
      "closes-in": { type: "string", default: "10m" },
      name: { type: "string", default: "Study grants" },
      criteria: { type: "string", default: "Students in any accredited course or bootcamp in 2026" },
      relayer: { type: "string", default: LUCKYSAVE_RELAYER },
      "relayer-keypair": { type: "string", default: DEFAULT_RELAYER_KEYPAIR },
      "draw-id": { type: "string" },
      crank: { type: "boolean", default: false },
      draw: { type: "string" },
      rpc: { type: "string", default: DEVNET_RPC },
      "program-id": { type: "string" },
      mint: { type: "string", default: DEVNET_USDC },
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
  console.log(lines.slice(0, lines.findIndex((l) => !l.startsWith("//"))).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(opt.help ? 0 : 1);
}

function pubkey(raw, what) {
  try {
    return new PublicKey(String(raw).trim());
  } catch {
    fail(`${what} is not a valid Solana address: ${raw}`);
  }
}

/** A keypair file (solana-keygen's JSON array of 64 numbers). Errors name the path, never the contents. */
function loadKeypair(path, missingHint = "") {
  if (!existsSync(path)) fail(`No keypair at ${path}.${missingHint}`);
  let bytes;
  try {
    bytes = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    fail(`${path} is not a JSON array of 64 numbers (the format solana-keygen writes).`);
  }
  if (!Array.isArray(bytes) || bytes.length !== 64 || bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) {
    fail(`${path} is not a JSON array of 64 numbers (the format solana-keygen writes).`);
  }
  return Keypair.fromSecretKey(Uint8Array.from(bytes));
}

function parseUsdc(raw) {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(String(raw).trim().replace(/^\$/, ""));
  return m ? BigInt(m[1]) * BigInt(1_000_000) + BigInt((m[2] ?? "").padEnd(6, "0")) : null;
}

function parseDuration(raw) {
  const m = /^(\d+)\s*(s|m|h|d)?$/i.exec(String(raw).trim());
  return m ? Number(m[1]) * { s: 1, m: 60, h: 3_600, d: 86_400 }[(m[2] ?? "s").toLowerCase()] : null;
}

const trim = (s) => s.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
const usdc = (base) => {
  const whole = base / BigInt(1_000_000);
  const frac = (base % BigInt(1_000_000)).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errorText = (err) => [err?.message ?? String(err), ...(err?.logs ?? err?.transactionLogs ?? [])].join("\n");
const programError = (err) => /Error Code: (\w+)/.exec(errorText(err))?.[1] ?? null;

// ---------- chain ----------

const main = loadKeypair(resolve(positionals[0]));
const idl = JSON.parse(readFileSync(IDL_PATH, "utf8"));
if (!idl.instructions.some((ix) => ix.name === "create_fair_draw")) fail("lib/idl/luckysave.json has no Fair Grants instructions. Run npm run sync-idl.");
const programId = pubkey(opt["program-id"] ?? idl.address, "The program id");
const mint = pubkey(opt.mint, "--mint");
const connection = new Connection(opt.rpc, "confirmed");
const program = new Program({ ...idl, address: programId.toBase58() }, new AnchorProvider(connection, new Wallet(main), { commitment: "confirmed" }));
const cluster = /devnet/.test(opt.rpc) ? "?cluster=devnet" : `?cluster=custom&customUrl=${encodeURIComponent(opt.rpc)}`;
const explorer = (kind, value) => `https://explorer.solana.com/${kind}/${value}${cluster}`;

function u64Le(value) {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(value);
  return out;
}

const fairPda = (organizer, drawId) => PublicKey.findProgramAddressSync([Buffer.from("fair"), organizer.toBuffer(), u64Le(drawId)], programId)[0];
const statusOf = (d) => Object.keys(d.status)[0];
const nowSecs = () => Math.floor(Date.now() / 1000);

/** Signs with `signers` (the first pays the fee), simulates first, sends, and prints the signature. */
async function send(label, ixs, signers) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signers[0].publicKey;
  if (opt["dry-run"]) {
    const { blockhash } = await connection.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.sign(...signers);
    const sim = await connection.simulateTransaction(tx);
    if (sim.value.err) {
      const err = new Error(`Simulation of "${label}" failed: ${JSON.stringify(sim.value.err)}`);
      err.logs = sim.value.logs ?? [];
      throw err;
    }
    console.log(`  [dry run] ${label}: simulation ok`);
    return null;
  }
  const signature = await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
  console.log(`  ${label}: ${signature}\n    ${explorer("tx", signature)}`);
  return signature;
}

async function fetchDraw(address) {
  const raw = await program.account.fairDraw.fetchNullable(address);
  if (!raw) fail(`No FairDraw at ${address.toBase58()} on ${opt.rpc}.`);
  return raw;
}

// ---------- create (re-runnable) ----------

/** The relayer keypair that co-signs entries; it must be the draw's relayer. Only its public key is printed. */
function relayerSigner(drawRelayer) {
  const path = resolve(opt["relayer-keypair"]);
  const keypair = loadKeypair(
    path,
    " Every entry needs the draw's relayer to co-sign: pass --relayer-keypair <path> (the relayer's keypair), or --applicants 0.",
  );
  if (!keypair.publicKey.equals(drawRelayer)) {
    fail(`The draw's relayer is ${drawRelayer.toBase58()}, but ${path} holds ${keypair.publicKey.toBase58()}: it can't co-sign this draw's entries.`);
  }
  return keypair;
}

function parseDrawId(raw) {
  if (!/^\d{1,20}$/.test(raw) || BigInt(raw) > U64_MAX) fail("--draw-id must be a u64.");
  return BigInt(raw);
}

async function create() {
  const grants = Number(opt.grants);
  if (!Number.isInteger(grants) || grants < 1 || grants > 20) fail("--grants must be 1 to 20.");
  const amount = parseUsdc(opt.amount);
  if (amount === null) fail("--amount must be a USDC amount like 2 or 2.5 (0 for places only).");
  const applicants = Number(opt.applicants);
  if (!Number.isInteger(applicants) || applicants < 0 || applicants > 200) fail("--applicants must be 0 to 200.");
  const closesIn = parseDuration(opt["closes-in"]);
  if (closesIn === null || closesIn < 30 || closesIn > 31_536_000) fail("--closes-in must be 30s to 365d, like 90s, 10m or 2h.");
  const name = trim(opt.name);
  if (Buffer.byteLength(name) < 1 || Buffer.byteLength(name) > 32) fail("--name must be 1 to 32 bytes of UTF-8 after trimming.");
  const criteria = trim(opt.criteria);
  if (Buffer.byteLength(criteria) > 200) fail("--criteria must be at most 200 bytes of UTF-8 after trimming.");

  const programInfo = await connection.getAccountInfo(programId).catch((err) => fail(`Can't reach ${opt.rpc}: ${err.message}`));
  if (!programInfo?.executable) fail(`No program is deployed at ${programId.toBase58()} on ${opt.rpc}.`);

  // Which draw: one to resume (--draw, or --draw-id when it exists), or a new one.
  let fairDraw;
  let drawId;
  if (opt.draw) {
    fairDraw = pubkey(opt.draw, "--draw");
  } else {
    if (opt["draw-id"] !== undefined) drawId = parseDrawId(opt["draw-id"]);
    else {
      do drawId = randomBytes(8).readBigUInt64LE(0);
      while (drawId === BigInt(0));
    }
    fairDraw = fairPda(main.publicKey, drawId);
  }
  let existing = await program.account.fairDraw.fetchNullable(fairDraw);
  if (opt.draw && !existing) fail(`No FairDraw at ${fairDraw.toBase58()} on ${opt.rpc}.`);
  if (existing && !existing.organizer.equals(main.publicKey)) {
    console.log(`Note: the organizer of this draw is ${existing.organizer.toBase58()}, not your wallet; it can still fund and enter.`);
  }
  drawId = existing ? BigInt(existing.drawId.toString()) : drawId;

  const mainAta = getAssociatedTokenAddressSync(mint, main.publicKey);
  const [lamports, held] = await Promise.all([
    connection.getBalance(main.publicKey, "confirmed"),
    connection.getTokenAccountBalance(mainAta, "confirmed").then((r) => BigInt(r.value.amount)).catch(() => BigInt(0)),
  ]);
  console.log(`Wallet ${main.publicKey.toBase58()}: ${(lamports / LAMPORTS_PER_SOL).toFixed(4)} SOL, ${usdc(held)} USDC`);

  // Step 1: create (and fund every grant in the same transaction).
  const vault = existing ? existing.vault : getAssociatedTokenAddressSync(mint, fairDraw, true);
  if (existing) {
    console.log(`\n1. Create: already done, skipping. "${existing.name}" ${fairDraw.toBase58()} (status ${statusOf(existing)})`);
  } else {
    if (lamports < 0.1 * LAMPORTS_PER_SOL) fail("The organizer needs about 0.1 SOL (the draw account's rent is about 0.0625 SOL, plus fees).");
    const funding = amount * BigInt(grants);
    if (held < funding) fail(`The organizer holds ${usdc(held)} USDC, less than the ${usdc(funding)} the grants need.`);
    const relayer = pubkey(opt.relayer, "--relayer");
    const closesAt = nowSecs() + closesIn;
    console.log(`\n1. Create "${name}": ${grants} x ${usdc(amount)} USDC, closing in ${closesIn}s`);
    console.log(`  draw id ${drawId}\n  fair draw ${fairDraw.toBase58()}\n  vault ${vault.toBase58()}\n  relayer (co-signs every entry) ${relayer.toBase58()}`);
    const ixs = [
      await program.methods
        .createFairDraw(new BN(drawId.toString()), name, criteria, new BN(amount.toString()), grants, new BN(closesAt), relayer)
        .accountsPartial({
          organizer: main.publicKey,
          fairDraw,
          mint,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction(),
    ];
    if (funding > BigInt(0)) {
      ixs.push(
        await program.methods
          .fundFairDraw(new BN(funding.toString()))
          .accountsPartial({ funder: main.publicKey, fairDraw, mint, vault, funderTokenAccount: mainAta, tokenProgram: TOKEN_PROGRAM_ID })
          .instruction(),
      );
    }
    try {
      await send(funding > BigInt(0) ? `create + fund ${usdc(funding)} USDC` : "create", ixs, [main]);
    } catch (err) {
      if (/InstructionFallbackNotFound|Fallback functions are not supported|0x65\b/.test(errorText(err))) {
        fail("The deployed program has no Fair Grants instructions yet: deploy the upgrade first.");
      }
      throw err;
    }
    if (opt["dry-run"]) {
      console.log("\nDry run: the draw was not created, so funding and the applicants can't be simulated. Run again without --dry-run.");
      return;
    }
    existing = await fetchDraw(fairDraw);
  }

  // Step 2: fund up to every grant, while the draw is open and before its deadline.
  const perGrant = BigInt(existing.amountPerWinner.toString());
  const full = perGrant * BigInt(existing.winnersWanted);
  const open = statusOf(existing) === "open" && nowSecs() < Number(existing.closesAt.toString());
  if (full === BigInt(0)) {
    console.log("2. Fund: nothing to fund (places only).");
  } else {
    const inVault = await connection.getTokenAccountBalance(existing.vault, "confirmed").then((r) => BigInt(r.value.amount)).catch(() => BigInt(0));
    if (inVault >= full) console.log(`2. Fund: already done, skipping (the vault holds ${usdc(inVault)} of ${usdc(full)} USDC).`);
    else if (!open) console.log(`2. Fund: skipped, the deadline has passed (the vault holds ${usdc(inVault)} of ${usdc(full)} USDC).`);
    else {
      const topUp = full - inVault;
      const mine = await connection.getTokenAccountBalance(mainAta, "confirmed").then((r) => BigInt(r.value.amount)).catch(() => BigInt(0));
      if (mine < topUp) fail(`Your wallet holds ${usdc(mine)} USDC, less than the ${usdc(topUp)} still missing from the vault.`);
      await send(
        `fund ${usdc(topUp)} USDC (the vault had ${usdc(inVault)} of ${usdc(full)})`,
        [
          await program.methods
            .fundFairDraw(new BN(topUp.toString()))
            .accountsPartial({ funder: main.publicKey, fairDraw, mint: existing.mint, vault: existing.vault, funderTokenAccount: mainAta, tokenProgram: TOKEN_PROGRAM_ID })
            .instruction(),
        ],
        [main],
      );
    }
  }

  // Step 3: enter the missing demo applicants. They sign their own entries (via 0), the draw's relayer
  // co-signs each one (the program requires it), and your wallet pays the fees.
  const have = existing.entrants.length;
  const missing = Math.max(0, Math.min(applicants, 200) - have);
  if (missing === 0) {
    console.log(`3. Applicants: already done, skipping (${have} on the list).`);
  } else if (!open) {
    console.log(`3. Applicants: skipped, the draw is no longer taking applications (${have} on the list).`);
  } else {
    const relayerKey = relayerSigner(existing.relayer);
    console.log(`3. Entering ${missing} demo applicant${missing === 1 ? "" : "s"} (${have} already on the list), co-signed by the relayer ${relayerKey.publicKey.toBase58()}`);
    const people = Array.from({ length: missing }, () => Keypair.generate());
    for (let i = 0; i < people.length; i += ENTER_BATCH) {
      const batch = people.slice(i, i + ENTER_BATCH);
      const entries = await Promise.all(
        batch.map((p) =>
          program.methods.enterFairDraw(p.publicKey).accountsPartial({ signer: p.publicKey, relayer: relayerKey.publicKey, fairDraw }).instruction(),
        ),
      );
      await send(`enter applicants ${have + i + 1}-${have + i + batch.length}`, entries, [main, relayerKey, ...batch]);
    }
    console.log(`\nNew applicants (public keys):\n${people.map((p, i) => `  ${have + i + 1}. ${p.publicKey.toBase58()}`).join("\n")}`);
  }

  const closesAt = Number(existing.closesAt.toString());
  console.log(`\nDone. Page: /grants/${fairDraw.toBase58()}   Blink: /api/actions/apply?draw=${fairDraw.toBase58()}`);
  console.log(`Applications close at ${new Date(closesAt * 1000).toISOString()}.`);
  console.log(`Re-run (skips what is done):  node scripts/seed-fair.mjs ${positionals[0]} --draw ${fairDraw.toBase58()} --applicants ${applicants}`);
  console.log(`Then drive it to the end:     node scripts/seed-fair.mjs ${positionals[0]} --crank --draw ${fairDraw.toBase58()}`);
}

// ---------- crank ----------

async function crank() {
  if (!opt.draw) fail("--crank needs --draw <fair draw address>.");
  const fairDraw = pubkey(opt.draw, "--draw");
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    const d = await fetchDraw(fairDraw);
    const status = statusOf(d);
    const keys = { fairDraw, mint: d.mint, vault: d.vault };
    if (status === "open") {
      const wait = Number(d.closesAt.toString()) - Math.floor(Date.now() / 1000);
      if (d.entrants.length === 0 && wait <= 0) fail("Nobody applied: there is nothing to draw. The organizer can close the draw.");
      if (wait > 0) {
        console.log(`Applications close in ${wait}s; waiting...`);
        await sleep(Math.min(wait, 30) * 1000 + 1_000);
        continue;
      }
      try {
        await send("commit (lock the applicant list; only the grants the vault can pay stay on offer)", [await program.methods.commitFairDraw().accountsPartial({ fairDraw, vault: d.vault }).instruction()], [main]);
      } catch (err) {
        const name = programError(err);
        if (name === "DeadlineNotReached") {
          await sleep(3_000);
          continue;
        }
        if (name === "FairNotOpen") continue; // someone else locked it just now
        throw err;
      }
    } else if (status === "committed") {
      const slot = BigInt(await connection.getSlot("confirmed"));
      const ready = BigInt(d.targetSlot.toString()) + LEADER_GAP_SLOTS;
      if (slot <= ready) {
        console.log(`Waiting for blocks ${d.targetSlot} and ${ready} (${ready - slot + BigInt(1)} slots to go)...`);
        await sleep(2_000);
        continue;
      }
      try {
        await send("reveal (pick the recipients)", [await program.methods.revealFairDraw().accountsPartial({ fairDraw, slotHashes: SYSVAR_SLOT_HASHES_PUBKEY }).instruction()], [main]);
      } catch (err) {
        const name = programError(err);
        if (name === "TargetSlotNotReached") {
          await sleep(2_000);
          continue;
        }
        if (name === "FairNotCommitted") continue; // someone else picked them just now
        if (name !== "RevealExpired") throw err;
        await send("rearm (the pick window passed)", [await program.methods.rearmFairDraw().accountsPartial({ fairDraw, slotHashes: SYSVAR_SLOT_HASHES_PUBKEY }).instruction()], [main]);
      }
    } else if (status === "revealed") {
      const amount = BigInt(d.amountPerWinner.toString());
      const unpaid = d.winners.map((_, i) => i).filter((i) => !d.paid[i]);
      if (amount === BigInt(0) || unpaid.length === 0) break;
      for (let i = 0; i < unpaid.length; i += PAY_BATCH) {
        const batch = unpaid.slice(i, i + PAY_BATCH);
        const ixs = await Promise.all(
          batch.map((index) => {
            const winner = d.entrants[d.winners[index]].wallet;
            return program.methods
              .payFairWinner(index)
              .accountsPartial({
                payer: main.publicKey,
                ...keys,
                winner,
                winnerTokenAccount: getAssociatedTokenAddressSync(d.mint, winner, true),
                tokenProgram: TOKEN_PROGRAM_ID,
                associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
                systemProgram: SystemProgram.programId,
              })
              .instruction();
          }),
        );
        try {
          await send(`pay recipients ${batch.map((b) => b + 1).join(", ")} (${usdc(amount)} USDC each)`, ixs, [main]);
        } catch (err) {
          if (programError(err) !== "AlreadyPaid") throw err;
          break; // someone else paid one of them: re-read the draw and pay whoever is left
        }
      }
    } else {
      break;
    }
    if (opt["dry-run"]) {
      console.log("Dry run: stopping after the first step.");
      return;
    }
  }

  const d = await fetchDraw(fairDraw);
  console.log(`\nStatus: ${Object.keys(d.status)[0]}. Recipients (pick order):`);
  d.winners.forEach((entrant, i) => {
    console.log(`  ${i + 1}. applicant #${entrant + 1} ${d.entrants[entrant].wallet.toBase58()}${d.paid[i] ? " (paid)" : ""}`);
  });
  console.log(`Verify it in the browser at /grants/${fairDraw.toBase58()}.`);
}

(opt.crank ? crank() : create()).catch((err) => fail(errorText(err)));
