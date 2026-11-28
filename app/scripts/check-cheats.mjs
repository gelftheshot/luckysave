#!/usr/bin/env node
// Runs every attack of the /try-to-cheat page against the live devnet program and prints the error each one gets.
//
//   node scripts/check-cheats.mjs [--pool-id <u64>] [--rpc <url>] [--program-id <id>] [--links]
//
// Each attack is a real transaction built from the program's own instructions, sent to the RPC's
// simulateTransaction with signature checks off and the recent blockhash replaced: nothing lands, nothing is paid,
// and no keypair is needed (each attack pretends to be the signer it needs). Accounts are picked from live state the
// same way the page picks them (lib/cheat.ts). Funded accounts (the circle's relayer) pay the simulated fees, so
// every attack reaches the program's checks.
//
//   --pool-id n      the featured circle (default: the hackathon deployment's featured circle)
//   --rpc url        RPC endpoint (default https://api.devnet.solana.com)
//   --program-id k   program id (default: the address in lib/idl/luckysave.json)
//   --links          also print a Solana Explorer Inspector link per attack, to re-simulate it there
//
// Exit code 0 when every attack is refused with its intended error (or was not possible right now, with the
// reason printed); 1 when one was allowed or got another error. Reads no env file and prints public keys only.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import anchor from "@anchor-lang/core";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";

const { AnchorProvider, BN, Program } = anchor;

const IDL_PATH = fileURLToPath(new URL("../lib/idl/luckysave.json", import.meta.url));
const FEATURED_POOL_ID = "14404972323098870850";
const USDC = 1_000_000n;
const MIN_DEPOSIT = USDC;
/** A circle whose draw time is closer than this (seconds) counts as due: the chain clock may run a little ahead. */
const DUE_MARGIN_SECS = 20;

const { values: opt } = parseArgs({
  options: {
    "pool-id": { type: "string", default: FEATURED_POOL_ID },
    rpc: { type: "string", default: "https://api.devnet.solana.com" },
    "program-id": { type: "string" },
    links: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});
if (opt.help) {
  const lines = readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1);
  console.log(lines.slice(0, lines.findIndex((l) => !l.startsWith("//"))).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
  process.exit(0);
}
if (!/^\d{1,20}$/.test(opt["pool-id"])) {
  console.error("--pool-id must be a u64.");
  process.exit(1);
}

const idl = JSON.parse(readFileSync(IDL_PATH, "utf8"));
const programId = new PublicKey(opt["program-id"] ?? idl.address);
const connection = new Connection(opt.rpc, "confirmed");
const readOnly = {
  publicKey: PublicKey.default,
  signTransaction: async () => {
    throw new Error("read-only");
  },
  signAllTransactions: async () => {
    throw new Error("read-only");
  },
};
const program = new Program({ ...idl, address: programId.toBase58() }, new AnchorProvider(connection, readOnly, {}));
const anchorErrors = new Map(idl.errors.map((e) => [e.code, e.name]));
/** Anchor's own constraint errors these attacks can hit (anchor-lang ErrorCode). */
const ANCHOR_CODES = new Map([
  [2000, "ConstraintMut"],
  [2001, "ConstraintHasOne"],
  [2002, "ConstraintSigner"],
  [2003, "ConstraintRaw"],
  [2006, "ConstraintSeeds"],
  [2012, "ConstraintAddress"],
  [2014, "ConstraintTokenMint"],
  [2015, "ConstraintTokenOwner"],
  [3012, "AccountNotInitialized"],
  [3014, "AccountNotAssociatedTokenAccount"],
]);

const u64le = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const u32le = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const bn = (v) => new BN(v.toString());
const usd = (base) => `$${(Number(base) / 1e6).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
const short = (k) => `${k.slice(0, 4)}…${k.slice(-4)}`;
const ata = (mint, owner) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true);

function poolPda(poolId) {
  return PublicKey.findProgramAddressSync([Buffer.from("pool"), u64le(poolId)], programId)[0];
}

function toView(pubkey, raw) {
  return {
    address: pubkey.toBase58(),
    poolId: BigInt(raw.poolId.toString()),
    authority: raw.authority.toBase58(),
    relayer: raw.relayer.toBase58(),
    mint: raw.mint.toBase58(),
    vault: raw.vault.toBase58(),
    totalPrincipal: BigInt(raw.totalPrincipal.toString()),
    prizePot: BigInt(raw.prizePot.toString()),
    nextDrawAt: Number(raw.nextDrawAt.toString()),
    status: Object.keys(raw.status)[0].toLowerCase() === "drawing" ? "drawing" : "open",
    round: Number(raw.round.toString()),
    name: raw.name,
    savers: raw.savers.map((s) => ({
      owner: s.owner.toBase58(),
      balance: BigInt(s.balance.toString()),
      managed: s.managed === true,
    })),
  };
}

async function loadWorld() {
  const disc = idl.accounts.find((a) => a.name.toLowerCase() === "pool").discriminator;
  const accounts = await connection.getProgramAccounts(programId, {
    filters: [{ memcmp: { offset: 0, bytes: bs58.encode(Uint8Array.from(disc)) } }],
  });
  const circles = accounts.flatMap(({ pubkey, account }) => {
    try {
      return [toView(pubkey, program.coder.accounts.decode("pool", account.data))];
    } catch {
      return [];
    }
  });
  const featuredAddress = poolPda(BigInt(opt["pool-id"])).toBase58();
  const featured = circles.find((c) => c.address === featuredAddress);
  if (!featured) throw new Error(`The featured circle ${featuredAddress} was not found (or does not decode).`);
  // Token accounts the attacks may use: every vault, every saver's USDC account, the relayer's and the authority's.
  const keys = new Map();
  for (const c of circles) {
    keys.set(c.vault, c.vault);
    for (const owner of [...c.savers.map((s) => s.owner), c.relayer, c.authority]) {
      const k = ata(c.mint, owner).toBase58();
      keys.set(k, k);
    }
  }
  const list = [...keys.keys()];
  const infos = [];
  for (let i = 0; i < list.length; i += 100) {
    infos.push(...(await connection.getMultipleAccountsInfo(list.slice(i, i + 100).map((k) => new PublicKey(k)))));
  }
  const tokenAmounts = new Map();
  list.forEach((k, i) => {
    const info = infos[i];
    if (info && info.data.length >= 72) tokenAmounts.set(k, info.data.readBigUInt64LE(64));
  });
  const { blockhash } = await connection.getLatestBlockhash();
  return { circles, featured, tokenAmounts, blockhash, nowSecs: Math.floor(Date.now() / 1000) };
}

const hasTokenAccount = (world, mint, owner) => world.tokenAmounts.has(ata(mint, owner).toBase58());
const vaultAmount = (world, c) => world.tokenAmounts.get(c.vault) ?? 0n;
const ordered = (world) => [world.featured, ...world.circles.filter((c) => c.address !== world.featured.address)];
/** Circles with no draw running first (a draw freezes deposits, withdrawals and credits: DrawInProgress). */
const openFirst = (world) => [...ordered(world).filter((c) => c.status === "open"), ...ordered(world).filter((c) => c.status !== "open")];

// ---------- the attacks ----------

async function depositCent(world) {
  const c = openFirst(world)[0];
  const saver = c.savers.find((s) => hasTokenAccount(world, c.mint, s.owner));
  const owner = saver?.owner ?? [c.authority, world.featured.authority].find((k) => hasTokenAccount(world, c.mint, k)) ?? c.relayer;
  const ix = await program.methods
    .deposit(bn(10_000n))
    .accountsPartial({
      owner: new PublicKey(owner),
      pool: new PublicKey(c.address),
      mint: new PublicKey(c.mint),
      vault: new PublicKey(c.vault),
      ownerTokenAccount: ata(c.mint, owner),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
  return { circle: c, expect: "AmountTooSmall", ix, payer: world.featured.relayer, note: `wallet ${short(owner)} deposits $0.01` };
}

async function relayerRedirect(world) {
  const c = world.featured;
  const target = c.savers.find((s) => s.managed);
  const saverOwner = target ? target.owner : Keypair.generate().publicKey.toBase58();
  const destinations = [ata(c.mint, c.relayer), ata(c.mint, c.authority), new PublicKey(c.vault)];
  const destination = destinations.find((d) => world.tokenAmounts.has(d.toBase58()));
  const amount = target ? target.balance : MIN_DEPOSIT;
  const ix = await program.methods
    .withdraw(bn(amount))
    .accountsPartial({
      authoritySigner: new PublicKey(c.relayer),
      saverOwner: new PublicKey(saverOwner),
      pool: new PublicKey(c.address),
      mint: new PublicKey(c.mint),
      vault: new PublicKey(c.vault),
      ownerTokenAccount: destination,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return {
    circle: c,
    expect: "ConstraintTokenOwner",
    ix,
    payer: c.relayer,
    note: `relayer withdraws ${usd(amount)} of ${target ? "Google saver" : "a made-up Google saver"} ${short(saverOwner)} into ${short(destination.toBase58())}`,
  };
}

async function overdraw(world) {
  for (const c of openFirst(world)) {
    const saver = [...c.savers]
      .sort((a, b) => (b.balance > a.balance ? 1 : -1))
      .find((s) => hasTokenAccount(world, c.mint, s.owner) || s.managed);
    if (!saver) continue;
    const vault = vaultAmount(world, c);
    const amount = vault > saver.balance ? vault : saver.balance + USDC;
    const signer = hasTokenAccount(world, c.mint, saver.owner) ? saver.owner : c.relayer;
    const ix = await program.methods
      .withdraw(bn(amount))
      .accountsPartial({
        authoritySigner: new PublicKey(signer),
        saverOwner: new PublicKey(saver.owner),
        pool: new PublicKey(c.address),
        mint: new PublicKey(c.mint),
        vault: new PublicKey(c.vault),
        ownerTokenAccount: ata(c.mint, saver.owner),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return {
      circle: c,
      expect: "InsufficientBalance",
      ix,
      payer: world.featured.relayer,
      note: `saver ${short(saver.owner)} (${usd(saver.balance)} saved) withdraws ${usd(amount)}`,
    };
  }
  // Nobody saves anywhere: a wallet with no savings tries to take the vault's money.
  const c = world.featured;
  const amount = vaultAmount(world, c) > 0n ? vaultAmount(world, c) : MIN_DEPOSIT;
  const ix = await program.methods
    .withdraw(bn(amount))
    .accountsPartial({
      authoritySigner: new PublicKey(c.authority),
      saverOwner: new PublicKey(c.authority),
      pool: new PublicKey(c.address),
      mint: new PublicKey(c.mint),
      vault: new PublicKey(c.vault),
      ownerTokenAccount: ata(c.mint, c.authority),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return {
    circle: c,
    expect: "SaverNotFound",
    ix,
    payer: c.relayer,
    note: `nobody saves yet: wallet ${short(c.authority)} with no savings withdraws ${usd(amount)}`,
  };
}

async function earlyDraw(world) {
  const notDue = ordered(world).filter((c) => c.status === "open" && c.nextDrawAt > world.nowSecs + DUE_MARGIN_SECS);
  const c = notDue[0];
  if (!c) {
    return { skip: "every circle's draw is due (or running) right now, so starting it is allowed for anyone: nothing is early" };
  }
  const ix = await program.methods.startDraw().accountsPartial({ pool: new PublicKey(c.address) }).instruction();
  return {
    circle: c,
    expect: "DrawNotReady",
    ix,
    payer: world.featured.relayer,
    note: `start_draw ${c.nextDrawAt - world.nowSecs}s before the draw time`,
  };
}

async function fakeRandomness(world) {
  const c = world.featured;
  const pool = new PublicKey(c.address);
  const drawRecord = PublicKey.findProgramAddressSync([Buffer.from("draw"), pool.toBuffer(), u32le(c.round + 1)], programId)[0];
  const fake = Keypair.generate().publicKey;
  const built = await program.methods
    .draw()
    .accountsPartial({
      payer: new PublicKey(c.relayer),
      pool,
      drawRecord,
      slotHashes: SYSVAR_SLOT_HASHES_PUBKEY,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  // Swap the real SlotHashes sysvar for the attacker's own account.
  built.keys = built.keys.map((k) => (k.pubkey.equals(SYSVAR_SLOT_HASHES_PUBKEY) ? { ...k, pubkey: fake } : k));
  return { circle: c, expect: "ConstraintAddress", ix: built, payer: c.relayer, note: `draw reads ${short(fake.toBase58())} as SlotHashes` };
}

async function creditUnfunded(world) {
  // The relayer pays for the receipt: use a circle run by the featured circle's (funded) server key.
  const c = openFirst(world).find((x) => x.relayer === world.featured.relayer) ?? world.featured;
  const allocated = c.totalPrincipal + c.prizePot;
  const vault = vaultAmount(world, c);
  const unallocated = vault > allocated ? vault - allocated : 0n;
  const amount = ((unallocated + USDC - 1n) / USDC) * USDC + 1_000n * USDC;
  const owner = Keypair.generate().publicKey;
  const paymentId = Keypair.generate().publicKey.toBytes();
  const pool = new PublicKey(c.address);
  const receipt = PublicKey.findProgramAddressSync([Buffer.from("receipt"), pool.toBuffer(), paymentId], programId)[0];
  const ix = await program.methods
    .creditDeposit(owner, bn(amount), Array.from(paymentId))
    .accountsPartial({
      relayer: new PublicKey(c.relayer),
      pool,
      vault: new PublicKey(c.vault),
      receipt,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return {
    circle: c,
    expect: "UnallocatedFundsMissing",
    ix,
    payer: world.featured.relayer,
    note: `relayer credits ${usd(amount)} to ${short(owner.toBase58())}; unallocated in vault: ${usd(unallocated)}`,
  };
}

const ATTACKS = [
  ["1. Save 1 cent to farm chances", depositCent],
  ["2. Our own server tries to take a Google user's savings", relayerRedirect],
  ["3. Withdraw more than you saved", overdraw],
  ["4. Start the draw early to pick a convenient block", earlyDraw],
  ["5. Feed the draw fake randomness", fakeRandomness],
  ["6. Credit myself money I never deposited", creditUnfunded],
];

function decode(value) {
  const logs = value.logs ?? [];
  const line = logs.find((l) => l.includes("Error Code:"));
  const m = line && /(?:caused by account: (\w+)\. )?Error Code: (\w+)\. Error Number: (\d+)\. Error Message: (.*?)\.?$/.exec(line);
  if (m) return { name: m[2], code: Number(m[3]), account: m[1] ?? null, message: m[4] };
  const custom = value.err?.InstructionError?.[1]?.Custom;
  if (typeof custom === "number") {
    return { name: anchorErrors.get(custom) ?? ANCHOR_CODES.get(custom) ?? null, code: custom, account: null, message: null };
  }
  return { name: null, code: null, account: null, message: JSON.stringify(value.err) };
}

async function simulate(world, ix, payer) {
  const message = new TransactionMessage({
    payerKey: new PublicKey(payer),
    recentBlockhash: world.blockhash,
    instructions: [ix],
  }).compileToLegacyMessage();
  const tx = new VersionedTransaction(message);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
      return { value: res.value, message };
    } catch (err) {
      if (attempt >= 1) throw err;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

async function main() {
  console.log(`LuckySave: try to cheat (simulations only, nothing lands)\n  RPC ${opt.rpc}\n  Program ${programId.toBase58()}`);
  const world = await loadWorld();
  const f = world.featured;
  console.log(
    `  Featured circle ${JSON.stringify(f.name)} ${f.address}: ${f.status}, ${f.savers.length} savers, ` +
      `principal ${usd(f.totalPrincipal)}, prize ${usd(f.prizePot)}, vault ${usd(vaultAmount(world, f))}, ` +
      `draw time ${f.nextDrawAt - world.nowSecs >= 0 ? "in" : "passed"} ${Math.abs(f.nextDrawAt - world.nowSecs)}s, ${world.circles.length} circles in all\n`,
  );
  let failures = 0;
  for (const [title, plan] of ATTACKS) {
    const attack = await plan(world);
    if (attack.skip) {
      console.log(`${title}\n  NOT POSSIBLE RIGHT NOW: ${attack.skip}\n`);
      continue;
    }
    const { value, message } = await simulate(world, attack.ix, attack.payer);
    const got = decode(value);
    const ok = value.err !== null && got.name === attack.expect;
    if (!ok) failures++;
    const circleLabel = attack.circle.address === f.address ? "featured circle" : `circle ${JSON.stringify(attack.circle.name)}`;
    console.log(`${title}\n  ${circleLabel}: ${attack.note}`);
    if (value.err === null) console.log("  ALLOWED: the simulation succeeded");
    else
      console.log(
        `  ${ok ? "REFUSED as intended" : `UNEXPECTED (wanted ${attack.expect})`}: ${got.name ?? "?"} (${got.code ?? "-"})` +
          `${got.account ? ` on account ${got.account}` : ""}${got.message ? `: ${got.message}` : ""}`,
      );
    if (opt.links) {
      const b64 = Buffer.from(message.serialize()).toString("base64");
      console.log(`  Inspector: https://explorer.solana.com/tx/inspector?cluster=devnet&message=${encodeURIComponent(b64)}`);
    }
    console.log("");
  }
  console.log(failures === 0 ? "Every attack was refused by the program." : `${failures} attack(s) did not get the intended error.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
