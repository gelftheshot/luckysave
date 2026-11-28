/**
 * Server helpers shared by the Fair Grants routes (app/api/fair/**) and the
 * apply blink (app/api/actions/apply): the wallet entry the relayer co-signs,
 * the removed wallets it refuses, the order in which the crank serves due
 * draws, and error answers.
 */
import { EventParser } from "@anchor-lang/core";
import { PublicKey, Transaction, type Connection, type Keypair } from "@solana/web3.js";
import { anchorErrorName, humanizeError, programErrorName } from "../errors";
import { cleanName } from "../circles";
import {
  buildEnterFairDrawIx,
  fairStage,
  MAX_FAIR_REMOVED,
  nextFairStep,
  type FairDrawView,
  type FairStage,
  type FairStatus,
  type FairStep,
} from "../fair";
import { ENV_USDC_MINT, getProgram, PROGRAM_ID } from "../program";
import { errorResponse, fail } from "./http";

/**
 * Whether the server spends its own SOL on a grant draw (fees, a recipient's
 * new token account): only for draws that use the app's test-dollar mint.
 * Anyone can create a mint and a draw that uses it, and the amounts the app
 * shows in dollars only mean dollars for the app's mint.
 */
export function usesAppMint(draw: Pick<FairDrawView, "mint">): boolean {
  return draw.mint === ENV_USDC_MINT.toBase58();
}

export const FAIR_FOREIGN_MINT_MESSAGE =
  "This grant draw doesn't use LuckySave's test dollars, so the server can't do this for it. Anyone can still do it from their own wallet.";

/** HTTP status for the program (and Anchor) errors these routes can meet. */
const FAIR_ERROR_STATUS: Record<string, number> = {
  AccountNotSigner: 403,
  ConstraintTokenOwner: 409,
  Unauthorized: 403,
  FairNotOpen: 409,
  FairClosedForEntries: 409,
  FairFull: 409,
  AlreadyEntered: 409,
  RemovedByOrganizer: 403,
  NotEntrant: 404,
  FairNotCommitted: 409,
  FairNotRevealed: 409,
  Underfunded: 409,
  AlreadyPaid: 409,
  NothingToPay: 409,
  DeadlineNotReached: 409,
  NoEntrants: 409,
  RevealExpired: 409,
  FairRearmNotAllowed: 409,
  NotAWinner: 400,
  CloseNotAllowed: 409,
  TargetSlotNotReached: 409,
};

/** A Fair Grants error as a status and a JSON body, or null when it is not one (then use errorResponse). */
export function fairErrorBody(err: unknown): { status: number; body: { ok: false; error: string; code: string } } | null {
  const code = programErrorName(err) ?? anchorErrorName(err);
  if (!code || !FAIR_ERROR_STATUS[code]) return null;
  return { status: FAIR_ERROR_STATUS[code], body: { ok: false, error: humanizeError(err), code } };
}

/** Like errorResponse, with a fitting status and the program's error name as `code` for Fair Grants errors. */
export function fairErrorResponse(err: unknown): Response {
  const known = fairErrorBody(err);
  if (known) return fail(known.status, known.body.error, { code: known.body.code });
  return errorResponse(err);
}

// ---------- wallet entries the relayer co-signs ----------

/**
 * The wallet entry the relayer co-signs (POST /api/actions/apply, which the
 * grant page's wallet apply uses too): built here, never taken from a
 * client. Exactly one instruction, enter_fair_draw(applicant) with the
 * applicant as `signer` and the server key as `relayer`; the applicant pays
 * the fee; the server's own recent blockhash. The relayer signs it here
 * (partialSign), and the wallet adds its own signature. The relayer is
 * read-only and not the fee payer, so co-signing costs it nothing.
 *
 * The caller must have checked the draw first (entryProblem with the app's
 * relayer, removedWallets, its rate limits). This throws when the draw's
 * relayer is not `relayer`: the program would refuse the entry anyway.
 */
export async function buildCosignedEntry(
  connection: Connection,
  relayer: Keypair,
  draw: Pick<FairDrawView, "address" | "relayer">,
  applicant: PublicKey,
): Promise<{ transaction: Transaction; blockhash: string; lastValidBlockHeight: number }> {
  if (draw.relayer !== relayer.publicKey.toBase58()) throw new Error("This grant draw's co-signer is not this server's key.");
  if (applicant.equals(relayer.publicKey)) throw new Error("The server's own key can't apply.");
  const [ix, latest] = await Promise.all([
    buildEnterFairDrawIx(getProgram(connection), { signer: applicant, draw, entrant: applicant }),
    connection.getLatestBlockhash("confirmed"),
  ]);
  const transaction = new Transaction({ feePayer: applicant, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight }).add(ix);
  transaction.partialSign(relayer);
  return { transaction, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight };
}

/** Base64 of a partially signed transaction (the wallet's signature still missing), checking the ones present. */
export function serializePartiallySigned(tx: Transaction): string {
  return Buffer.from(tx.serialize({ requireAllSignatures: false, verifySignatures: true })).toString("base64");
}

// ---------- removed wallets ----------

/** Transactions of a draw scanned for EntrantRemoved events (only when `removed` is full). */
export const REMOVED_SCAN_LIMIT = 200;
const REMOVED_SCAN_BATCH = 20;
const REMOVED_CACHE_MS = 30_000;
const removedCache = new Map<string, { at: number; newest: string | undefined; wallets: Set<string> }>();

/**
 * Every wallet the organizer removed from `draw`, as far as the server can
 * tell. The account remembers only the first MAX_FAIR_REMOVED (50) in
 * `removed`; later removals still work but are only EntrantRemoved events, and
 * the program lets those wallets apply again. So when `removed` is full, the
 * draw's latest REMOVED_SCAN_LIMIT transactions are read for those events
 * (strictly bounded, cached for 30 seconds, then only newer transactions are
 * read). The relayer refuses to co-sign any wallet in the result. Best effort:
 * a removal older than the scanned window is missed, and the organizer can
 * remove that wallet again before the deadline.
 */
export async function removedWallets(
  connection: Connection,
  draw: Pick<FairDrawView, "address" | "removed">,
  nowMs = Date.now(),
): Promise<Set<string>> {
  const wallets = new Set(draw.removed);
  if (draw.removed.length < MAX_FAIR_REMOVED) return wallets;
  const cached = removedCache.get(draw.address);
  if (cached && nowMs - cached.at < REMOVED_CACHE_MS) {
    cached.wallets.forEach((w) => wallets.add(w));
    return wallets;
  }
  const sigs = await connection.getSignaturesForAddress(
    new PublicKey(draw.address),
    { limit: REMOVED_SCAN_LIMIT, ...(cached?.newest ? { until: cached.newest } : {}) },
    "confirmed",
  );
  const found = new Set(cached?.wallets ?? []);
  const ok = sigs.filter((s) => !s.err).map((s) => s.signature);
  const parser = new EventParser(PROGRAM_ID, getProgram(connection).coder);
  for (let i = 0; i < ok.length; i += REMOVED_SCAN_BATCH) {
    const txs = await connection.getTransactions(ok.slice(i, i + REMOVED_SCAN_BATCH), {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    });
    for (const tx of txs) {
      const logs = tx?.meta?.logMessages;
      if (!logs) continue;
      try {
        for (const event of parser.parseLogs([...logs])) {
          if (event.name.replace(/_/g, "").toLowerCase() !== "entrantremoved") continue;
          const data = event.data as { fairDraw?: PublicKey; fair_draw?: PublicKey; entrant?: PublicKey };
          const fairDraw = data.fairDraw ?? data.fair_draw;
          if (fairDraw?.toBase58() === draw.address && data.entrant) found.add(data.entrant.toBase58());
        }
      } catch {
        // A log line this IDL cannot decode must not hide the other removals.
      }
    }
  }
  if (removedCache.size > 200) removedCache.clear();
  removedCache.set(draw.address, { at: nowMs, newest: sigs[0]?.signature ?? cached?.newest, wallets: found });
  found.forEach((w) => wallets.add(w));
  return wallets;
}

/** Forget the removed-wallet scans (tests). */
export function resetRemovedCache(): void {
  removedCache.clear();
}

// ---------- the crank's due draws ----------

export type DueFairDraw = { draw: FairDrawView; step: Exclude<FairStep, { kind: "none" }> };

/**
 * The draws the crank should move now, most urgent first: reveals and
 * re-arms (a reveal nobody sends can be re-rolled, so it is time-sensitive),
 * then locks at the deadline, then payments. Within a kind, the oldest
 * deadline first.
 */
export function dueFairDraws(draws: FairDrawView[], nowSecs: number, slot: bigint): DueFairDraw[] {
  const rank: Record<DueFairDraw["step"]["kind"], number> = { reveal: 0, rearm: 0, commit: 1, pay: 2 };
  return draws
    .flatMap((draw) => {
      const step = nextFairStep(draw, nowSecs, slot);
      return step.kind === "none" ? [] : [{ draw, step }];
    })
    .sort((a, b) => rank[a.step.kind] - rank[b.step.kind] || a.draw.closesAt - b.draw.closesAt);
}

/** A grant draw for lists: JSON-safe (u64 values as decimal strings), without the applicant list. */
export type FairDrawSummary = {
  address: string;
  organizer: string;
  drawId: string;
  relayer: string;
  mint: string;
  vault: string;
  status: FairStatus;
  stage: FairStage;
  /** Cleaned for display (one line, no invisible characters); chosen by the organizer, not verified. */
  name: string;
  criteria: string;
  /** Base units per recipient; "0" = allocation only. */
  amountPerWinner: string;
  winnersWanted: number;
  closesAt: number;
  createdAt: number;
  committedAt: number;
  revealedAt: number;
  applicants: number;
  /** Recipients picked so far (0 before the reveal). */
  recipients: number;
  paidCount: number;
  /** The draw's relayer is this server's key, so Google sign-in can apply through /api/fair/enter. */
  googleSignIn: boolean;
};

export function toFairDrawSummary(draw: FairDrawView, nowSecs: number, relayer: string | null): FairDrawSummary {
  return {
    address: draw.address,
    organizer: draw.organizer,
    drawId: draw.drawId.toString(),
    relayer: draw.relayer,
    mint: draw.mint,
    vault: draw.vault,
    status: draw.status,
    stage: fairStage(draw, nowSecs),
    name: cleanName(draw.name),
    criteria: cleanName(draw.criteria),
    amountPerWinner: draw.amountPerWinner.toString(),
    winnersWanted: draw.winnersWanted,
    closesAt: draw.closesAt,
    createdAt: draw.createdAt,
    committedAt: draw.committedAt,
    revealedAt: draw.revealedAt,
    applicants: draw.entrants.length,
    recipients: draw.winners.length,
    paidCount: draw.paid.filter(Boolean).length,
    googleSignIn: relayer !== null && draw.relayer === relayer,
  };
}

/** Open draws first (soonest deadline first), then the rest, newest first. */
export function sortFairDraws<T extends Pick<FairDrawView, "status" | "closesAt" | "createdAt">>(draws: T[]): T[] {
  return [...draws].sort((a, b) => {
    const openA = a.status === "open" ? 0 : 1;
    const openB = b.status === "open" ? 0 : 1;
    if (openA !== openB) return openA - openB;
    return openA === 0 ? a.closesAt - b.closesAt : b.createdAt - a.createdAt;
  });
}
