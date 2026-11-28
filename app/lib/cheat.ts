/**
 * The "Try to cheat" sandbox (/try-to-cheat). Each attack is a real transaction built from the program's own
 * instructions with real accounts picked from live devnet state (a saver, the circle's relayer, a circle whose draw is
 * not due yet). It is run through the RPC's simulateTransaction with signature checks off and the blockhash
 * replaced, so nothing lands and nothing is paid, and every attack may pretend to be the signer it needs. The
 * program's refusal is then decoded from the simulation's error and logs.
 *
 * scripts/check-cheats.mjs runs the same attacks against devnet from the command line.
 */
import type { Program } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  Keypair,
  PublicKey,
  SYSVAR_SLOT_HASHES_PUBKEY,
  TransactionMessage,
  VersionedTransaction,
  type Connection,
  type Message,
  type SimulatedTransactionResponse,
  type TransactionInstruction,
} from "@solana/web3.js";
import { circleTitle } from "./circles";
import { CLUSTER, MIN_DEPOSIT, USDC_UNIT } from "./constants";
import { PROGRAM_ERRORS } from "./errors";
import { formatCountdown, formatUsd, shortAddress } from "./format";
import {
  buildCreditDepositIx,
  buildDepositIx,
  buildDrawIx,
  buildStartDrawIx,
  buildWithdrawIx,
  fetchCircles,
  getProgram,
  POOL_ADDRESS,
  type PoolView,
} from "./program";

export type AttackId = "dust" | "redirect" | "overdraw" | "early" | "randomness" | "credit";

export const ATTACK_IDS: AttackId[] = ["dust", "redirect", "overdraw", "early", "randomness", "credit"];

/** One cent in base units: the "dust" deposit. */
export const CENT = BigInt(10_000);

/** A circle whose draw time is closer than this counts as due: the chain's clock can run a little ahead of ours. */
export const DUE_MARGIN_SECS = 20;

/** Shown when the RPC fails twice. */
export const BUSY_MESSAGE = "Devnet is busy right now. Try again in a moment.";

// ---------- live state ----------

/** What the attacks are planned from: live circles and the token accounts they may use. */
export type World = {
  /** The featured circle. */
  featured: PoolView;
  /** Every circle, the featured one first. */
  circles: PoolView[];
  /** Base units held by each token account that exists, by address. A missing key means no such account. */
  tokenAmounts: ReadonlyMap<string, bigint>;
  /** A recent blockhash for the messages (the simulation replaces it anyway). */
  blockhash: string;
  /** Wall-clock unix seconds when the state was read. */
  nowSecs: number;
};

const ata = (mint: string, owner: string) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true);

/** Circles whose accounts are checked: the featured one and a few others (enough for a not-due draw). */
const MAX_CIRCLES = 10;
/** Savers per circle whose USDC accounts are checked, largest balances first. */
const MAX_SAVERS_CHECKED = 12;

/** The token accounts the attacks may use: each vault, the relayer's, the authority's and the biggest savers'. */
export function tokenAccountsToCheck(circles: PoolView[]): string[] {
  const keys = new Set<string>();
  for (const c of circles.slice(0, MAX_CIRCLES)) {
    keys.add(c.vault);
    const savers = [...c.savers].sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
    for (const owner of [c.relayer, c.authority, ...savers.slice(0, MAX_SAVERS_CHECKED).map((s) => s.owner)]) {
      keys.add(ata(c.mint, owner).toBase58());
    }
  }
  return [...keys];
}

/** An SPL token account's amount (u64 at byte 64), or null when the data is too short to be one. */
export function tokenAmountOf(data: Uint8Array): bigint | null {
  if (data.length < 72) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
}

/** Runs `fn`, and once more after a short pause if it throws (devnet's public RPC rate-limits bursts). */
export async function withRetry<T>(fn: () => Promise<T>, delayMs = 1200): Promise<T> {
  try {
    return await fn();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return fn();
  }
}

export async function loadWorld(connection: Connection): Promise<World> {
  const all = await withRetry(() => fetchCircles(connection));
  const featured = all.find((c) => c.address === POOL_ADDRESS.toBase58());
  if (!featured) throw new Error("The featured circle could not be read.");
  const circles = [featured, ...all.filter((c) => c !== featured)];
  const keys = tokenAccountsToCheck(circles);
  const tokenAmounts = new Map<string, bigint>();
  for (let i = 0; i < keys.length; i += 100) {
    const chunk = keys.slice(i, i + 100);
    const infos = await withRetry(() =>
      connection.getMultipleAccountsInfo(
        chunk.map((k) => new PublicKey(k)),
        "confirmed",
      ),
    );
    infos.forEach((info, j) => {
      const amount = info ? tokenAmountOf(info.data) : null;
      if (amount !== null) tokenAmounts.set(chunk[j], amount);
    });
  }
  const { blockhash } = await withRetry(() => connection.getLatestBlockhash("confirmed"));
  return { featured, circles, tokenAmounts, blockhash, nowSecs: Math.floor(Date.now() / 1000) };
}

// ---------- planning ----------

export type ReadyPlan = {
  ok: true;
  circle: PoolView;
  /** Pays the (simulated) fee: an account that holds devnet SOL, so the simulation reaches the program. */
  payer: PublicKey;
  /** The program error this attack is meant to hit. */
  expect: string;
  /** What this run tries, with the real accounts and amounts. */
  scenario: string;
  build: (program: Program) => Promise<TransactionInstruction>;
};

export type Plan = ReadyPlan | { ok: false; reason: string };

/** Sources of fresh keys and payment ids (random by default; fixed in tests). */
export type PlanKeys = { fresh?: () => PublicKey; paymentId?: () => Uint8Array };

const usd = (base: bigint) => formatUsd(base);
const short = (key: string | PublicKey) => shortAddress(typeof key === "string" ? key : key.toBase58());
const byBalance = (a: { balance: bigint }, b: { balance: bigint }) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0);

function hasTokenAccount(world: World, circle: PoolView, owner: string): boolean {
  return world.tokenAmounts.has(ata(circle.mint, owner).toBase58());
}

function vaultAmount(world: World, circle: PoolView): bigint {
  return world.tokenAmounts.get(circle.vault) ?? BigInt(0);
}

/** Replaces one account of a built instruction (every other byte stays the program's own encoding). */
export function swapAccount(ix: TransactionInstruction, from: PublicKey, to: PublicKey): TransactionInstruction {
  if (!ix.keys.some((k) => k.pubkey.equals(from))) throw new Error(`${from.toBase58()} is not in the instruction`);
  ix.keys = ix.keys.map((k) => (k.pubkey.equals(from) ? { ...k, pubkey: to } : k));
  return ix;
}

/**
 * Circles with no draw running first (the featured one leads), then the rest. While a draw runs, the program freezes
 * deposits, withdrawals and credits for a few seconds and would answer DrawInProgress before the rule under test.
 */
function openFirst(world: World): PoolView[] {
  return [...world.circles.filter((c) => c.status === "open"), ...world.circles.filter((c) => c.status !== "open")];
}

/** Why an attack uses a circle other than the featured one, as a sentence (empty when it uses the featured one). */
function elsewhereNote(circle: PoolView, featured: PoolView, otherwise: string): string {
  if (circle.address === featured.address) return "";
  const why = featured.status === "drawing" ? "a draw is running in" : otherwise;
  return ` (${why[0].toUpperCase()}${why.slice(1)} ${circleTitle(featured)} right now, so this uses another circle.)`;
}

function randomPaymentId(): Uint8Array {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytes;
}

/** Picks real accounts for an attack from live state. Pure: no network. */
export function planAttack(id: AttackId, world: World, keys: PlanKeys = {}): Plan {
  const fresh = keys.fresh ?? (() => Keypair.generate().publicKey);
  const featured = world.featured;
  const relayer = new PublicKey(featured.relayer);
  const title = circleTitle(featured);

  switch (id) {
    case "dust": {
      // A saver with a USDC account (the deposit comes from it), else a wallet that holds test dollars.
      const circle = openFirst(world)[0];
      const saver = [...circle.savers].sort(byBalance).find((s) => hasTokenAccount(world, circle, s.owner));
      const owner =
        saver?.owner ?? [circle.authority, featured.authority].find((k) => hasTokenAccount(world, circle, k)) ?? circle.relayer;
      return {
        ok: true,
        circle,
        payer: relayer,
        expect: "AmountTooSmall",
        scenario:
          `${saver ? `Saver ${short(owner)}` : `A wallet that holds test dollars (${short(owner)})`} tries to save $0.01 in ${circleTitle(circle)}.` +
          elsewhereNote(circle, featured, "nobody can save in"),
        build: (program) => buildDepositIx(program, { owner: new PublicKey(owner), pool: circle, amount: CENT }),
      };
    }

    case "redirect": {
      // The relayer may withdraw for Google savers, but only into the saver's own account: send it to the relayer's.
      const target = [...featured.savers].sort(byBalance).find((s) => s.managed);
      const saverOwner = target ? new PublicKey(target.owner) : fresh();
      const choices: { key: PublicKey; label: string }[] = [
        { key: ata(featured.mint, featured.relayer), label: "its own account" },
        { key: ata(featured.mint, featured.authority), label: "the circle admin's account" },
        { key: new PublicKey(featured.vault), label: "the circle's vault" },
      ];
      const destination = choices.find((d) => world.tokenAmounts.has(d.key.toBase58())) ?? choices[0];
      const amount = target?.balance ?? MIN_DEPOSIT;
      return {
        ok: true,
        circle: featured,
        payer: relayer,
        expect: "ConstraintTokenOwner",
        scenario: target
          ? `LuckySave's server key (${short(relayer)}) asks to withdraw Google saver ${short(saverOwner)}'s ${usd(amount)} into ${destination.label} (${short(destination.key)}).`
          : `Nobody in ${title} signed in with Google right now, so the server key (${short(relayer)}) targets a made-up Google saver (${short(saverOwner)}) and asks for ${usd(amount)} into ${destination.label}. The program checks where the money would go before it even looks up the saver.`,
        build: async (program) =>
          swapAccount(
            await buildWithdrawIx(program, { signer: relayer, owner: saverOwner, pool: featured, amount }),
            ata(featured.mint, saverOwner.toBase58()),
            destination.key,
          ),
      };
    }

    case "overdraw": {
      for (const circle of openFirst(world)) {
        // The withdrawal pays into the saver's own USDC account; a Google saver's can be opened by the relayer.
        const saver = [...circle.savers].sort(byBalance).find((s) => hasTokenAccount(world, circle, s.owner) || s.managed);
        if (!saver) continue;
        const vault = vaultAmount(world, circle);
        const amount = vault > saver.balance ? vault : saver.balance + USDC_UNIT;
        const bySaver = hasTokenAccount(world, circle, saver.owner);
        const signer = new PublicKey(bySaver ? saver.owner : circle.relayer);
        const who = bySaver ? `Saver ${short(saver.owner)}` : `Google saver ${short(saver.owner)}`;
        return {
          ok: true,
          circle,
          payer: relayer,
          expect: "InsufficientBalance",
          scenario:
            `${who} has ${usd(saver.balance)} saved in ${circleTitle(circle)} and asks to withdraw ${usd(amount)}` +
            (vault > saver.balance ? ": everything in the circle's vault, including other people's savings and the prize." : ".") +
            (bySaver ? "" : " The request goes through LuckySave's server key, which acts for Google savers.") +
            elsewhereNote(circle, featured, "nobody is saving in"),
          build: (program) => buildWithdrawIx(program, { signer, owner: new PublicKey(saver.owner), pool: circle, amount }),
        };
      }
      // Nobody saves in any circle: a wallet with no savings asks for the vault's money.
      const owner = new PublicKey(featured.authority);
      const vault = vaultAmount(world, featured);
      const amount = vault > BigInt(0) ? vault : MIN_DEPOSIT;
      return {
        ok: true,
        circle: featured,
        payer: relayer,
        expect: "SaverNotFound",
        scenario: `Nobody is saving right now, so the closest test is a wallet with no savings (${short(owner)}, the circle's creator) asking to withdraw the ${usd(amount)} in ${title}'s vault.`,
        build: (program) => buildWithdrawIx(program, { signer: owner, owner, pool: featured, amount }),
      };
    }

    case "early": {
      const circle = world.circles.find((c) => c.status === "open" && c.nextDrawAt > world.nowSecs + DUE_MARGIN_SECS);
      if (!circle) {
        return {
          ok: false,
          reason:
            "Every circle's draw is due right now, and once a draw is due anyone may start it, so there is nothing early to try. Even then, the caller can't choose a block whose hash is already known: the program commits to a block 8 slots (about 3 seconds) in the future. Try again after the next draw.",
        };
      }
      const elsewhere = circle.address === featured.address ? "" : ` (${title}'s draw is due right now, so this uses another circle.)`;
      return {
        ok: true,
        circle,
        payer: relayer,
        expect: "DrawNotReady",
        scenario: `${circleTitle(circle)}'s next draw is in ${formatCountdown(circle.nextDrawAt - world.nowSecs)}. The attacker calls start_draw now.${elsewhere}`,
        build: (program) => buildStartDrawIx(program, { caller: relayer, pool: circle }),
      };
    }

    case "randomness": {
      const fake = fresh();
      return {
        ok: true,
        circle: featured,
        payer: relayer,
        expect: "ConstraintAddress",
        scenario: `The attacker runs ${title}'s draw with an account they control (${short(fake)}) in place of Solana's record of recent block hashes.`,
        build: async (program) =>
          swapAccount(await buildDrawIx(program, { caller: relayer, pool: featured }), SYSVAR_SLOT_HASHES_PUBKEY, fake),
      };
    }

    case "credit": {
      // The relayer pays for the receipt account, so use a circle run by the featured circle's (funded) server key.
      const circle = openFirst(world).find((c) => c.relayer === featured.relayer) ?? featured;
      // Credit far more than the vault holds beyond everyone's savings and the prize.
      const allocated = circle.totalPrincipal + circle.prizePot;
      const vault = vaultAmount(world, circle);
      const unallocated = vault > allocated ? vault - allocated : BigInt(0);
      const amount = ((unallocated + USDC_UNIT - BigInt(1)) / USDC_UNIT) * USDC_UNIT + BigInt(1_000) * USDC_UNIT;
      const owner = fresh();
      const paymentId = (keys.paymentId ?? randomPaymentId)();
      return {
        ok: true,
        circle,
        payer: relayer,
        expect: "UnallocatedFundsMissing",
        scenario:
          `LuckySave's server key (${short(relayer)}) credits ${usd(amount)} to the attacker's wallet (${short(owner)}), but only ${usd(unallocated)} in ${circleTitle(circle)}'s vault isn't already someone's savings or the prize.` +
          elsewhereNote(circle, featured, "nothing can be credited in"),
        build: (program) =>
          buildCreditDepositIx(program, { relayer: new PublicKey(circle.relayer), pool: circle, owner, amount, paymentId }),
      };
    }
  }
}

// ---------- simulation ----------

/** The attack as a legacy transaction message: one instruction, the fee payer first. */
export function attackMessage(ix: TransactionInstruction, payer: PublicKey, blockhash: string): Message {
  return new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [ix] }).compileToLegacyMessage();
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** Solana Explorer's transaction inspector for this message, where anyone can simulate it again. */
export function inspectorUrl(message: Message): string {
  return `https://explorer.solana.com/tx/inspector?cluster=${CLUSTER}&message=${encodeURIComponent(toBase64(message.serialize()))}`;
}

/** Anchor's own error codes that account checks can raise (anchor-lang ErrorCode). */
const ANCHOR_ERRORS: Record<number, string> = {
  2000: "ConstraintMut",
  2001: "ConstraintHasOne",
  2002: "ConstraintSigner",
  2003: "ConstraintRaw",
  2006: "ConstraintSeeds",
  2012: "ConstraintAddress",
  2014: "ConstraintTokenMint",
  2015: "ConstraintTokenOwner",
  3012: "AccountNotInitialized",
  3014: "AccountNotAssociatedTokenAccount",
};

export function errorNameForCode(code: number): string | null {
  if (code >= 6000 && code < 6000 + PROGRAM_ERRORS.length) return PROGRAM_ERRORS[code - 6000].name;
  return ANCHOR_ERRORS[code] ?? null;
}

export type Verdict = {
  /** refused: the program returned an error; allowed: it accepted; failed: stopped before or outside the program. */
  outcome: "refused" | "allowed" | "failed";
  errorName: string | null;
  errorCode: number | null;
  /** The account an account check failed on (Anchor names it), if any. */
  account: string | null;
  /** The program's own message, or the runtime error for `failed`. */
  detail: string | null;
  logs: string[];
};

const ANCHOR_ERROR_LINE = /(?:caused by account: (\w+)\. )?Error Code: (\w+)\. Error Number: (\d+)\. Error Message: (.*?)\.?$/;

function customCode(err: unknown): number | null {
  const detail = (err as { InstructionError?: [number, unknown] } | null)?.InstructionError?.[1];
  const custom = (detail as { Custom?: unknown } | null)?.Custom;
  return typeof custom === "number" ? custom : null;
}

/** What the program said: its error name and number from the Anchor log line, else from the error code. */
export function decodeSimulation(value: Pick<SimulatedTransactionResponse, "err" | "logs">): Verdict {
  const logs = value.logs ?? [];
  if (value.err === null || value.err === undefined) {
    return { outcome: "allowed", errorName: null, errorCode: null, account: null, detail: null, logs };
  }
  const match = logs.map((line) => ANCHOR_ERROR_LINE.exec(line)).find(Boolean);
  if (match) {
    return { outcome: "refused", errorName: match[2], errorCode: Number(match[3]), account: match[1] ?? null, detail: match[4], logs };
  }
  const code = customCode(value.err);
  // Anchor and program codes start at 100; smaller ones come from other programs (token, system).
  if (code !== null && code >= 100) {
    return { outcome: "refused", errorName: errorNameForCode(code), errorCode: code, account: null, detail: null, logs };
  }
  return { outcome: "failed", errorName: null, errorCode: code, account: null, detail: JSON.stringify(value.err), logs };
}

/** The rule behind each refusal, in plain words. */
export const RULES: Record<string, string> = {
  AmountTooSmall:
    "Every deposit must be at least $1, so nobody can collect entries, or fill all 64 places in a circle, with pennies.",
  ConstraintTokenOwner:
    "Money leaving a saver's balance can only go to that saver's own account. Not even LuckySave's server can send it anywhere else.",
  InsufficientBalance: "You can only withdraw what you saved. Everyone else's savings and the prize stay in the vault.",
  SaverNotFound: "Only savers can withdraw, and only their own savings: a wallet with nothing saved gets nothing.",
  DrawNotReady: "Nobody can start a draw before its scheduled time, so nobody gets to choose the moment, or the block.",
  ConstraintAddress:
    "The draw only reads block hashes from Solana's own record (the SlotHashes sysvar, checked by its address), so nobody can hand it numbers they picked.",
  UnallocatedFundsMissing:
    "The server can only credit dollars that have really arrived in the circle's vault, so every saved dollar is backed by a dollar in the vault.",
  DrawInProgress: "While a draw is running, the saver list is frozen: no deposits or withdrawals until the winner is picked.",
  Unauthorized: "Only the saver, or LuckySave's server acting for a Google saver, can move a saver's money.",
  RemainderTooSmall: "A withdrawal must leave $0 or at least $1 saved.",
  NoPrize: "A draw needs a prize.",
  NoSavers: "A draw needs savers.",
};

export function ruleFor(errorName: string | null): string {
  return (errorName && RULES[errorName]) || "The program refused this transaction.";
}

export type AttackResult =
  | { kind: "unavailable"; reason: string }
  | {
      kind: "simulated";
      verdict: Verdict;
      /** The program error this attack is meant to hit. */
      expected: string;
      /** The program refused with the error this attack targets. */
      matched: boolean;
      scenario: string;
      circleName: string;
      inspectorUrl: string;
    };

/** Plans, builds and simulates one attack. Throws only when the RPC fails twice. */
export async function runAttack(
  connection: Connection,
  id: AttackId,
  world: World,
  program: Program = getProgram(connection),
): Promise<AttackResult> {
  const plan = planAttack(id, world);
  if (!plan.ok) return { kind: "unavailable", reason: plan.reason };
  const message = attackMessage(await plan.build(program), plan.payer, world.blockhash);
  const transaction = new VersionedTransaction(message);
  const { value } = await withRetry(() =>
    connection.simulateTransaction(transaction, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }),
  );
  const verdict = decodeSimulation(value);
  return {
    kind: "simulated",
    verdict,
    expected: plan.expect,
    matched: verdict.outcome === "refused" && verdict.errorName === plan.expect,
    scenario: plan.scenario,
    circleName: circleTitle(plan.circle),
    inspectorUrl: inspectorUrl(message),
  };
}
