/**
 * Fair Grants client (docs/SPEC.md "Fair Grants"): the FairDraw account, its
 * PDA and vault, decoding and listing, status helpers, an instruction builder
 * for every Fair Grants instruction, and the crank's next step. Shared by the
 * browser and the API routes; it uses the same Program, IDL and PROGRAM_ID as
 * lib/program.ts. The source of truth is programs/luckysave/src/fair.rs and
 * src/instructions/*fair*.rs (+ remove_entrant.rs).
 *
 * A sponsor posts N grants of $X (or $0 allocations, such as school seats);
 * people apply, and the draw's relayer (the app's server key) co-signs every
 * entry after its rate limit; at the deadline anyone locks the applicant list
 * (its hash is fixed before any random number exists), and the lock offers
 * only as many grants as the vault can pay; the reveal picks distinct
 * recipients from two later block hashes; anyone pays each recipient from the
 * draw's vault; lib/verifyFair.ts re-checks it all in the browser.
 */
import { BN, type Program } from "@anchor-lang/core";
import { sha256 } from "@noble/hashes/sha2";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  PublicKey,
  SystemProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
  type Connection,
  type GetProgramAccountsFilter,
  type Transaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { cleanName, randomPoolId, trimName } from "./circles";
import { LEADER_GAP_SLOTS, MAX_NAME_LEN } from "./constants";
import { u64Le } from "./pda";
import { getProgram, IDL, PROGRAM_ID } from "./program";

// ---------- constants (lib/fair.test.ts checks them against the synced IDL) ----------

/** Seed of a FairDraw PDA: ["fair", organizer, draw_id.to_le_bytes()]. */
export const FAIR_SEED = "fair";
/** Most applicants one draw can hold. */
export const MAX_FAIR_ENTRANTS = 200;
/** `winners_wanted` is 1 to this. */
export const MAX_FAIR_WINNERS = 20;
/** Longest criteria text, in bytes of UTF-8 after trimming. */
export const MAX_CRITERIA_LEN = 200;
/**
 * Removed wallets a draw remembers: the first 50 cannot apply again. Later
 * removals still work (before the deadline) but are only EntrantRemoved
 * events, so the server checks those too before it co-signs (lib/server/fair.ts).
 */
export const MAX_FAIR_REMOVED = 50;
/** `closes_at` is at most this far ahead of creation (365 days). */
export const MAX_FAIR_OPEN_SECS = 31_536_000;
/**
 * After the pick, anyone can pay the recipients for this long (30 days, in
 * seconds); then the organizer may close the draw with some still unpaid, and
 * their grants go back to the organizer with the rest of the vault.
 */
export const FAIR_PAYOUT_GRACE_SECS = 2_592_000;
/** `FairEntrant.via`: the applicant's own wallet signed (co-signed by the draw's relayer). */
export const FAIR_VIA_SELF = 0;
/** `FairEntrant.via`: the draw's relayer entered a verified Google sign-in. */
export const FAIR_VIA_RELAYER = 1;
/** Bytes of a FairDraw account (8 + FairDraw::INIT_SPACE). Its rent (about 0.0625 SOL) is paid by the organizer. */
export const FAIR_ACCOUNT_SPACE = 8_857;
/** Byte offsets (counting the 8-byte discriminator) for getProgramAccounts memcmp filters. */
export const FAIR_ORGANIZER_OFFSET = 8;
export const FAIR_MINT_OFFSET = 80;
export const FAIR_STATUS_OFFSET = 145;
/** `rearms` (u16): after `random`, before the variable-length fields (`name` starts at 341). */
export const FAIR_REARMS_OFFSET = 339;
/**
 * SlotHashes keeps the hashes of the latest 512 blocks. The reveal needs block
 * A (the first block at or after the target slot) to still be among them: past
 * target_slot + 512 the window has most likely passed and the draw is re-armed.
 */
export const SLOT_HASHES_ENTRIES = 512;

/** The FairDraw account discriminator, from the synced IDL. */
export const FAIR_DRAW_DISCRIMINATOR = Uint8Array.from(
  (IDL.accounts ?? []).find((a) => a.name.toLowerCase() === "fairdraw")?.discriminator ?? [],
);

const ZERO = BigInt(0);
const U64_MAX = BigInt("18446744073709551615");
const enc = new TextEncoder();

// ---------- addresses ----------

/** FairDraw: PDA ["fair", organizer, draw_id.to_le_bytes()] (draw_id: u64). */
export function findFairDrawPda(organizer: PublicKey, drawId: bigint, programId: PublicKey = PROGRAM_ID): PublicKey {
  if (drawId < ZERO || drawId > U64_MAX) throw new Error("draw_id must be a u64");
  return PublicKey.findProgramAddressSync([enc.encode(FAIR_SEED), organizer.toBytes(), u64Le(drawId)], programId)[0];
}

/**
 * The grant vault: ATA(fair draw PDA, mint). The PDA is off curve, so
 * allowOwnerOffCurve. USDC sent to the fair draw's address lands here.
 */
export function findFairVaultAta(fairDraw: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, fairDraw, true);
}

/** A random, non-zero u64 for a new draw (if it is taken, creation fails: retry with another). */
export function randomDrawId(): bigint {
  return randomPoolId();
}

/** A FairDraw address from a URL or request (base58). Null when invalid. */
export function parseFairDrawAddress(raw: unknown): PublicKey | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value)) return null;
  try {
    const key = new PublicKey(value);
    return key.toBase58() === value ? key : null;
  } catch {
    return null;
  }
}

// ---------- plain view of the account ----------

export type FairStatus = "open" | "committed" | "revealed" | "closed";

/** The one-byte status at FAIR_STATUS_OFFSET. */
export const FAIR_STATUS_CODES: Readonly<Record<FairStatus, number>> = { open: 0, committed: 1, revealed: 2, closed: 3 };

export type FairEntrantView = {
  wallet: string;
  /** FAIR_VIA_SELF (0): the wallet signed. FAIR_VIA_RELAYER (1): entered by the relayer for a verified Google sign-in. */
  via: number;
};

export type FairDrawView = {
  address: string;
  /** The sponsor: may remove applicants (until the deadline) and close the draw. */
  organizer: string;
  drawId: bigint;
  /** Server key that co-signs every entry, and enters verified Google sign-ins on its own. */
  relayer: string;
  mint: string;
  /** ATA(address, mint): the grant vault. */
  vault: string;
  status: FairStatus;
  /** Base units paid to each recipient; 0 = allocation only (nothing is funded or paid). */
  amountPerWinner: bigint;
  /**
   * 1 to 20 at creation. The lock lowers it to the grants the vault can pay
   * (possibly 0), so after the lock it is the number of grants on offer. The
   * draw picks min(winnersWanted, applicants).
   */
  winnersWanted: number;
  /** Unix seconds: applications while now < closesAt; the list can be locked at or after it. */
  closesAt: number;
  createdAt: number;
  /** 0 until the list is locked. */
  committedAt: number;
  /** 0 until the recipients are picked. */
  revealedAt: number;
  /** sha256 of the locked applicant wallets, in order (zeros before the lock). */
  listHash: Uint8Array;
  targetSlot: bigint;
  /** Block A: the first block at or after targetSlot, and its hash. */
  hashSlotA: bigint;
  slotHashA: Uint8Array;
  /** Block B: the first block at or after targetSlot + LEADER_GAP_SLOTS, and its hash. */
  hashSlotB: bigint;
  slotHashB: Uint8Array;
  /** sha256(slotHashA || slotHashB || address || listHash). */
  random: Uint8Array;
  /**
   * How many times rearm_fair_draw set a new target slot (0 normally). A
   * re-arm means nobody sent the pick while the earlier blocks were available:
   * one can be bad luck, several deserve a question.
   */
  rearms: number;
  /** Exactly as stored: chosen by the organizer, not unique and not verified. Show it through fairTitle(). */
  name: string;
  /** Exactly as stored (may be empty). Show it through cleanName(). */
  criteria: string;
  /** The applicants, in entry order. */
  entrants: FairEntrantView[];
  /** The recipients: indexes into `entrants`, in pick order. */
  winners: number[];
  /** paid[i]: recipient winners[i] has been paid. Always false in an allocation-only draw. */
  paid: boolean[];
  /** The first 50 wallets the organizer removed; they cannot apply again. */
  removed: string[];
};

type Numeric = { toString(): string } | number | bigint;
type Bytes = number[] | Uint8Array;
export type RawFairDraw = {
  organizer: PublicKey;
  drawId: Numeric;
  relayer: PublicKey;
  mint: PublicKey;
  vault: PublicKey;
  bump?: number;
  status: Record<string, unknown>;
  amountPerWinner: Numeric;
  winnersWanted: Numeric;
  closesAt: Numeric;
  createdAt: Numeric;
  committedAt: Numeric;
  revealedAt: Numeric;
  listHash: Bytes;
  targetSlot: Numeric;
  hashSlotA: Numeric;
  slotHashA: Bytes;
  hashSlotB: Numeric;
  slotHashB: Bytes;
  random: Bytes;
  rearms: Numeric;
  name: string;
  criteria: string;
  entrants: { wallet: PublicKey; via: Numeric }[];
  winners: Numeric[];
  paid: boolean[];
  removed: PublicKey[];
};

const big = (v: Numeric) => BigInt(v.toString());
const num = (v: Numeric) => Number(v.toString());
const bn = (v: bigint) => new BN(v.toString());

function statusOf(raw: Record<string, unknown>): FairStatus {
  const key = Object.keys(raw ?? {})[0]?.toLowerCase();
  return key === "committed" || key === "revealed" || key === "closed" ? key : "open";
}

export function toFairDrawView(address: PublicKey, raw: RawFairDraw): FairDrawView {
  return {
    address: address.toBase58(),
    organizer: raw.organizer.toBase58(),
    drawId: big(raw.drawId),
    relayer: raw.relayer.toBase58(),
    mint: raw.mint.toBase58(),
    vault: raw.vault.toBase58(),
    status: statusOf(raw.status),
    amountPerWinner: big(raw.amountPerWinner),
    winnersWanted: num(raw.winnersWanted),
    closesAt: num(raw.closesAt),
    createdAt: num(raw.createdAt),
    committedAt: num(raw.committedAt),
    revealedAt: num(raw.revealedAt),
    listHash: Uint8Array.from(raw.listHash),
    targetSlot: big(raw.targetSlot),
    hashSlotA: big(raw.hashSlotA),
    slotHashA: Uint8Array.from(raw.slotHashA),
    hashSlotB: big(raw.hashSlotB),
    slotHashB: Uint8Array.from(raw.slotHashB),
    random: Uint8Array.from(raw.random),
    rearms: num(raw.rearms),
    name: typeof raw.name === "string" ? raw.name : "",
    criteria: typeof raw.criteria === "string" ? raw.criteria : "",
    entrants: raw.entrants.map((e) => ({ wallet: e.wallet.toBase58(), via: num(e.via) })),
    winners: raw.winners.map(num),
    paid: raw.paid.map((p) => p === true),
    removed: raw.removed.map((k) => k.toBase58()),
  };
}

function hasFairDiscriminator(data: Uint8Array): boolean {
  if (FAIR_DRAW_DISCRIMINATOR.length !== 8 || data.length < 8) return false;
  return FAIR_DRAW_DISCRIMINATOR.every((b, i) => data[i] === b);
}

/** Decodes FairDraw account data; null when it is not a FairDraw this IDL can read. */
export function decodeFairDraw(connection: Connection, address: PublicKey, data: Uint8Array): FairDrawView | null {
  if (!hasFairDiscriminator(data)) return null;
  try {
    const raw = getProgram(connection).coder.accounts.decode("fairDraw", Buffer.from(data)) as RawFairDraw;
    return toFairDrawView(address, raw);
  } catch {
    return null;
  }
}

// ---------- fetchers ----------

/** One draw; null when the address holds no FairDraw of this program. */
export async function fetchFairDraw(connection: Connection, address: PublicKey): Promise<FairDrawView | null> {
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info || !info.owner.equals(PROGRAM_ID)) return null;
  return decodeFairDraw(connection, address, info.data);
}

export type FairDrawFilter = { organizer?: PublicKey; mint?: PublicKey; status?: FairStatus };

/** getProgramAccounts filters for FairDraw accounts: by discriminator, then optionally organizer, mint and status. */
export function fairDrawFilters(opts: FairDrawFilter = {}): GetProgramAccountsFilter[] {
  const filters: GetProgramAccountsFilter[] = [{ memcmp: { offset: 0, bytes: bs58.encode(FAIR_DRAW_DISCRIMINATOR) } }];
  if (opts.organizer) filters.push({ memcmp: { offset: FAIR_ORGANIZER_OFFSET, bytes: opts.organizer.toBase58() } });
  if (opts.mint) filters.push({ memcmp: { offset: FAIR_MINT_OFFSET, bytes: opts.mint.toBase58() } });
  if (opts.status) {
    filters.push({ memcmp: { offset: FAIR_STATUS_OFFSET, bytes: bs58.encode([FAIR_STATUS_CODES[opts.status]]) } });
  }
  return filters;
}

/**
 * Every FairDraw of the program (optionally filtered), in no particular order.
 * Accounts this IDL cannot decode are skipped instead of failing the list.
 */
export async function fetchFairDraws(connection: Connection, opts: FairDrawFilter = {}): Promise<FairDrawView[]> {
  const accounts = await connection.getProgramAccounts(PROGRAM_ID, { commitment: "confirmed", filters: fairDrawFilters(opts) });
  return accounts.flatMap(({ pubkey, account }) => {
    const view = decodeFairDraw(connection, pubkey, account.data);
    return view ? [view] : [];
  });
}

// ---------- status helpers (pure) ----------

type Pick2<K extends keyof FairDrawView> = Pick<FairDrawView, K>;

/** Recipients the draw picks: min(winnersWanted, applicants). */
export function winnersToPick(draw: Pick2<"winnersWanted" | "entrants">): number {
  return Math.min(draw.winnersWanted, draw.entrants.length);
}

/** A $0 draw hands out places (school seats, turn order); nothing is funded or paid. */
export function isAllocationOnly(draw: Pick2<"amountPerWinner">): boolean {
  return draw.amountPerWinner === ZERO;
}

/**
 * What paying every recipient costs with today's applicants:
 * amountPerWinner × min(winnersWanted, applicants) (program `required_funding`).
 * The lock no longer requires it (see lockWinners); it is for pre-lock text only.
 */
export function requiredFunding(draw: Pick2<"amountPerWinner" | "winnersWanted" | "entrants">): bigint {
  return draw.amountPerWinner * BigInt(winnersToPick(draw));
}

/** Every grant funded, however many people apply: amountPerWinner × winnersWanted. */
export function fullFunding(draw: Pick2<"amountPerWinner" | "winnersWanted">): bigint {
  return draw.amountPerWinner * BigInt(draw.winnersWanted);
}

/** How much more the vault needs to pay every recipient with today's applicants (0 when covered or allocation-only). Pre-lock text only. */
export function fundingShortfall(draw: Pick2<"amountPerWinner" | "winnersWanted" | "entrants">, vaultBalance: bigint): bigint {
  const need = requiredFunding(draw) - vaultBalance;
  return need > ZERO ? need : ZERO;
}

/**
 * The grants the lock would offer with `vaultBalance` in the vault (program
 * `lock_winners`): for a paid draw, min(winnersWanted, floor(vault / amount)),
 * possibly 0; an allocation-only draw keeps winnersWanted. Before the lock it
 * is "how many grants are funded"; the lock stores it as winnersWanted.
 */
export function lockWinners(draw: Pick2<"amountPerWinner" | "winnersWanted">, vaultBalance: bigint): number {
  if (draw.amountPerWinner <= ZERO) return draw.winnersWanted;
  if (vaultBalance <= ZERO) return 0;
  const affordable = vaultBalance / draw.amountPerWinner;
  return affordable >= BigInt(draw.winnersWanted) ? draw.winnersWanted : Number(affordable);
}

/**
 * Whether close_fair_draw would succeed now, and why (the program has the
 * final say; the cluster clock can be a few seconds off):
 * - no_applicants: Open with nobody on the list, at or after the deadline (this cancels the draw);
 * - nothing_to_pay: Revealed, allocation-only or nobody picked: at once;
 * - all_paid: Revealed and every recipient paid;
 * - grace_passed: Revealed, FAIR_PAYOUT_GRACE_SECS (30 days) after the pick, with `unpaid` recipients still unpaid;
 * - sweep: already Closed (moves anything sent to the vault since);
 * - not allowed: accepting (before the deadline), pending_lock (people applied: the list must be locked and
 *   paid out), picking (locked, not picked yet) or unpaid (until `graceEndsAt`).
 * The whole vault balance goes to the organizer's own token account.
 */
export type FairCloseReason =
  | "no_applicants"
  | "nothing_to_pay"
  | "all_paid"
  | "grace_passed"
  | "sweep"
  | "accepting"
  | "pending_lock"
  | "picking"
  | "unpaid";

export type FairCloseState = {
  allowed: boolean;
  reason: FairCloseReason;
  /** Recipients not paid yet (paid draws after the pick). */
  unpaid: number;
  /** Revealed paid draws: when closing becomes possible with recipients still unpaid (revealedAt + 30 days). */
  graceEndsAt: number | null;
};

export function fairCloseState(
  draw: Pick2<"status" | "closesAt" | "entrants" | "amountPerWinner" | "paid" | "revealedAt">,
  nowSecs: number,
): FairCloseState {
  const state = (allowed: boolean, reason: FairCloseReason, unpaid = 0, graceEndsAt: number | null = null): FairCloseState => ({
    allowed,
    reason,
    unpaid,
    graceEndsAt,
  });
  switch (draw.status) {
    case "open":
      if (nowSecs < draw.closesAt) return state(false, "accepting");
      return draw.entrants.length === 0 ? state(true, "no_applicants") : state(false, "pending_lock");
    case "committed":
      return state(false, "picking");
    case "revealed": {
      if (draw.amountPerWinner <= ZERO || draw.paid.length === 0) return state(true, "nothing_to_pay");
      const unpaid = draw.paid.filter((p) => p !== true).length;
      if (unpaid === 0) return state(true, "all_paid");
      const graceEndsAt = draw.revealedAt + FAIR_PAYOUT_GRACE_SECS;
      return nowSecs >= graceEndsAt ? state(true, "grace_passed", unpaid, graceEndsAt) : state(false, "unpaid", unpaid, graceEndsAt);
    }
    default:
      return state(true, "sweep");
  }
}

export type FairRecipient = {
  /** Position in pick order (the `winner_index` of pay_fair_winner). */
  index: number;
  /** Index into `entrants`. */
  entrant: number;
  wallet: string;
  via: number;
  paid: boolean;
};

/** The recipients in pick order, with their wallets. Empty before the reveal. */
export function fairRecipients(draw: Pick2<"winners" | "entrants" | "paid">): FairRecipient[] {
  return draw.winners.flatMap((entrant, index) => {
    const e = draw.entrants[entrant];
    return e ? [{ index, entrant, wallet: e.wallet, via: e.via, paid: draw.paid[index] === true }] : [];
  });
}

/** Pick positions still to be paid (none for allocation-only draws or before the reveal). */
export function unpaidWinnerIndexes(draw: Pick2<"status" | "amountPerWinner" | "winners" | "paid">): number[] {
  if (draw.status !== "revealed" || draw.amountPerWinner === ZERO) return [];
  return draw.winners.flatMap((_, i) => (draw.paid[i] === true ? [] : [i]));
}

/** The last slot before the reveal can run: it needs both block hashes (target_slot + LEADER_GAP_SLOTS). */
export function revealReadyAfterSlot(draw: Pick2<"targetSlot">): bigint {
  return draw.targetSlot + BigInt(LEADER_GAP_SLOTS);
}

/**
 * Where a draw stands, for the UI:
 * - accepting: open for applications (now < closesAt)
 * - ready_to_lock: the deadline passed and people applied; anyone can lock the list
 * - no_applicants: the deadline passed and nobody is on the list; the organizer can close it
 * - picking: the list is locked; waiting for the two block hashes
 * - paying: recipients picked; some are not paid yet
 * - complete: recipients picked and all paid (or an allocation-only draw)
 * - closed: leftover funds went back to the organizer
 */
export type FairStage = "accepting" | "ready_to_lock" | "no_applicants" | "picking" | "paying" | "complete" | "closed";

export function fairStage(
  draw: Pick2<"status" | "closesAt" | "entrants" | "amountPerWinner" | "winners" | "paid">,
  nowSecs: number,
): FairStage {
  switch (draw.status) {
    case "open":
      if (nowSecs < draw.closesAt) return "accepting";
      return draw.entrants.length > 0 ? "ready_to_lock" : "no_applicants";
    case "committed":
      return "picking";
    case "revealed":
      return unpaidWinnerIndexes(draw).length > 0 ? "paying" : "complete";
    default:
      return "closed";
  }
}

export const FAIR_STAGE_LABELS: Readonly<Record<FairStage, string>> = {
  accepting: "Open for applications",
  ready_to_lock: "Applications closed",
  no_applicants: "Closed, nobody applied",
  picking: "List locked, picking recipients",
  paying: "Recipients picked, paying",
  complete: "Recipients picked",
  closed: "Finished",
};

export type EntryProblem = {
  /**
   * The program error the entry would fail with, or FOREIGN_RELAYER: the
   * draw's co-signer is not this app's server key, so the app cannot get its
   * entries co-signed (the program would refuse them with Unauthorized).
   */
  code: "FOREIGN_RELAYER" | "Unauthorized" | "FairNotOpen" | "FairClosedForEntries" | "AlreadyEntered" | "RemovedByOrganizer" | "FairFull";
  message: string;
};

export const FOREIGN_RELAYER_MESSAGE =
  "Applications to this grant draw are co-signed by another server, not LuckySave's, so you can't apply to it here.";

/**
 * Why `wallet` cannot apply right now, in the program's own order
 * (enter_fair_draw), or null when it can. Pass `appRelayer` (the app's
 * server key, or null when it has none) to also require that the draw's
 * relayer, which must co-sign every entry, is that key. The program has the
 * final say: the cluster clock can be a few seconds off wall time.
 */
export function entryProblem(
  draw: Pick2<"address" | "relayer" | "status" | "closesAt" | "entrants" | "removed">,
  wallet: string,
  nowSecs: number,
  appRelayer?: string | null,
): EntryProblem | null {
  if (appRelayer !== undefined && (appRelayer === null || draw.relayer !== appRelayer)) {
    return { code: "FOREIGN_RELAYER", message: FOREIGN_RELAYER_MESSAGE };
  }
  if (wallet === draw.address) return { code: "Unauthorized", message: "The draw's own address can't apply." };
  if (draw.status !== "open") {
    return { code: "FairNotOpen", message: "Applications are closed: the applicant list is already locked." };
  }
  if (nowSecs >= draw.closesAt) return { code: "FairClosedForEntries", message: "Applications closed at the deadline." };
  if (draw.entrants.some((e) => e.wallet === wallet)) {
    return { code: "AlreadyEntered", message: "You've already applied. You're on the applicant list." };
  }
  if (draw.removed.includes(wallet)) {
    return { code: "RemovedByOrganizer", message: "The organizer removed this account from this draw, so it can't apply again." };
  }
  if (draw.entrants.length >= MAX_FAIR_ENTRANTS) {
    return { code: "FairFull", message: `This draw is full: it already has ${MAX_FAIR_ENTRANTS} applicants.` };
  }
  return null;
}

/** The grant draw's page: /grants/<address>. actions.json maps it to the apply blink. */
export function grantPath(address: string): string {
  return `/grants/${encodeURIComponent(address)}`;
}

/** The apply blink's Action API URL, e.g. https://site/api/actions/apply?draw=<address>. */
export function applyBlinkApiUrl(origin: string, address: string): string {
  return `${origin.trim().replace(/\/+$/, "")}/api/actions/apply?draw=${encodeURIComponent(address)}`;
}

/** What to call a draw on screen: its cleaned name, or "Grant draw" when it has none. */
export function fairTitle(draw: Pick2<"name">): string {
  return cleanName(draw.name) || "Grant draw";
}

// ---------- form checks (the program has the final say) ----------

export type TextCheck = { ok: true; value: string; bytes: number } | { ok: false; error: string; bytes: number };

/** Mirrors validate_fair_name: 1 to 32 bytes of UTF-8 once trimmed. */
export function checkFairName(raw: string): TextCheck {
  const value = trimName(raw);
  const bytes = enc.encode(value).length;
  if (bytes === 0) return { ok: false, error: "Give your grants a name.", bytes };
  if (bytes > MAX_NAME_LEN) {
    return {
      ok: false,
      error: `That name is too long. Use up to ${MAX_NAME_LEN} characters (emoji and accented letters count as 2 to 4).`,
      bytes,
    };
  }
  return { ok: true, value, bytes };
}

/** Mirrors validate_criteria: at most 200 bytes of UTF-8 once trimmed (may be empty). */
export function checkCriteria(raw: string): TextCheck {
  const value = trimName(raw);
  const bytes = enc.encode(value).length;
  if (bytes > MAX_CRITERIA_LEN) {
    return {
      ok: false,
      error: `Keep the criteria to ${MAX_CRITERIA_LEN} characters (emoji and accented letters count as 2 to 4).`,
      bytes,
    };
  }
  return { ok: true, value, bytes };
}

/** sha256 of the organizer's published removal reason (UTF-8): the `reason_hash` of remove_entrant. */
export function reasonHash(reason: string): Uint8Array {
  return sha256(enc.encode(reason));
}

// ---------- the crank's next step (pure) ----------

export type FairWait = "accepting" | "no_applicants" | "waiting_for_blocks" | "complete" | "closed";

export type FairStep =
  | { kind: "commit" }
  | { kind: "reveal" }
  | { kind: "rearm" }
  | { kind: "pay"; winnerIndexes: number[] }
  | { kind: "none"; wait: FairWait };

/**
 * What the permissionless crank should do next:
 * - commit any Open draw at or after closesAt that has applicants, whatever
 *   the vault holds: the lock offers only the grants the vault can pay;
 * - reveal once the slot is past target_slot + LEADER_GAP_SLOTS, while block A
 *   is still in SlotHashes; rearm once it has most likely left (past
 *   target_slot + 512). The program decides exactly: callers fall back to
 *   rearm on RevealExpired, and to reveal on FairRearmNotAllowed;
 * - pay every unpaid recipient of a revealed paid draw;
 * - otherwise nothing (closing is the organizer's call).
 */
export function nextFairStep(
  draw: Pick2<"status" | "closesAt" | "entrants" | "amountPerWinner" | "targetSlot" | "winners" | "paid">,
  nowSecs: number,
  slot: bigint,
): FairStep {
  switch (draw.status) {
    case "open": {
      if (nowSecs < draw.closesAt) return { kind: "none", wait: "accepting" };
      if (draw.entrants.length === 0) return { kind: "none", wait: "no_applicants" };
      return { kind: "commit" };
    }
    case "committed": {
      if (slot <= revealReadyAfterSlot(draw)) return { kind: "none", wait: "waiting_for_blocks" };
      return slot > draw.targetSlot + BigInt(SLOT_HASHES_ENTRIES) ? { kind: "rearm" } : { kind: "reveal" };
    }
    case "revealed": {
      const unpaid = unpaidWinnerIndexes(draw);
      return unpaid.length > 0 ? { kind: "pay", winnerIndexes: unpaid } : { kind: "none", wait: "complete" };
    }
    default:
      return { kind: "none", wait: "closed" };
  }
}

// ---------- instruction builders ----------
// Account names follow the IDL. Every account is passed explicitly, so Anchor
// never has to fetch the FairDraw to resolve a seed or a relation.

type DrawKeys = Pick2<"address" | "mint" | "vault">;
const key = (address: string) => new PublicKey(address);

/**
 * create_fair_draw(draw_id, name, criteria, amount_per_winner, winners_wanted,
 * closes_at, relayer): the organizer signs and pays for the FairDraw account
 * (8,857 bytes) and its vault. `relayer` must co-sign every entry: the app
 * passes its own server key. Returns the instruction and the new addresses.
 */
export async function buildCreateFairDrawIx(
  program: Program,
  p: {
    organizer: PublicKey;
    drawId: bigint;
    name: string;
    criteria: string;
    amountPerWinner: bigint;
    winnersWanted: number;
    closesAt: number;
    relayer: PublicKey;
    mint: PublicKey;
  },
) {
  const fairDraw = findFairDrawPda(p.organizer, p.drawId);
  const vault = findFairVaultAta(fairDraw, p.mint);
  const ix = await program.methods
    .createFairDraw(bn(p.drawId), p.name, p.criteria, bn(p.amountPerWinner), p.winnersWanted, new BN(p.closesAt), p.relayer)
    .accountsPartial({
      organizer: p.organizer,
      fairDraw,
      mint: p.mint,
      vault,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
  return { ix, fairDraw, vault };
}

/**
 * fund_fair_draw(amount): anyone adds USDC from their own ATA, while the draw
 * is open. Fund before the deadline: anyone can lock the list at the deadline.
 * Leftovers go to the organizer at close.
 */
export async function buildFundFairDrawIx(program: Program, p: { funder: PublicKey; draw: DrawKeys; amount: bigint }) {
  const mint = key(p.draw.mint);
  return program.methods
    .fundFairDraw(bn(p.amount))
    .accountsPartial({
      funder: p.funder,
      fairDraw: key(p.draw.address),
      mint,
      vault: key(p.draw.vault),
      funderTokenAccount: getAssociatedTokenAddressSync(mint, p.funder),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
}

/**
 * enter_fair_draw(entrant), accounts { signer, relayer, fair_draw }: `signer`
 * is the entrant itself (via 0) or the draw's relayer (via 1, a verified
 * Google sign-in), and the draw's relayer (`draw.relayer`) co-signs as
 * `relayer` either way. For a Google user it sits in both positions and signs
 * once. Anyone may pay the fee. Without the relayer's signature the program
 * fails with Anchor's AccountNotSigner (3010).
 */
export async function buildEnterFairDrawIx(
  program: Program,
  p: { signer: PublicKey; draw: Pick2<"address" | "relayer">; entrant: PublicKey },
) {
  return program.methods
    .enterFairDraw(p.entrant)
    .accountsPartial({ signer: p.signer, relayer: key(p.draw.relayer), fairDraw: key(p.draw.address) })
    .instruction();
}

/** enter_fair_draw's instruction discriminator, from the synced IDL. */
const ENTER_DISCRIMINATOR = Uint8Array.from(
  (IDL.instructions ?? []).find((ix) => ix.name === "enter_fair_draw")?.discriminator ?? [],
);

/**
 * Checks a wallet entry the server co-signed (POST /api/actions/apply) before
 * the wallet signs it. Null when it is exactly: one instruction, the
 * program's enter_fair_draw(entrant) with accounts [entrant (signer), the
 * draw's relayer (signer), the draw (writable)], the entrant paying the fee,
 * a recent blockhash, and a valid relayer signature already on it. Otherwise
 * what is wrong, so the wallet never signs anything else.
 */
export function entryTxProblem(
  tx: Transaction,
  p: { draw: Pick2<"address" | "relayer">; entrant: PublicKey; programId?: PublicKey },
): string | null {
  const programId = p.programId ?? PROGRAM_ID;
  const relayer = key(p.draw.relayer);
  if (tx.instructions.length !== 1) return "it must hold exactly one instruction";
  const [ix] = tx.instructions;
  if (!ix.programId.equals(programId)) return "it calls another program";
  const data = Uint8Array.from(ix.data);
  if (ENTER_DISCRIMINATOR.length !== 8 || data.length !== 40 || !ENTER_DISCRIMINATOR.every((b, i) => data[i] === b)) {
    return "it is not an application";
  }
  if (!new PublicKey(data.subarray(8, 40)).equals(p.entrant)) return "it applies for another wallet";
  const [signer, relayerMeta, fairDraw] = ix.keys;
  if (ix.keys.length !== 3 || !signer.pubkey.equals(p.entrant) || !signer.isSigner) return "your wallet is not its signer";
  if (!relayerMeta.pubkey.equals(relayer) || !relayerMeta.isSigner || relayerMeta.isWritable) return "it has the wrong co-signer";
  if (fairDraw.pubkey.toBase58() !== p.draw.address || !fairDraw.isWritable) return "it names another grant draw";
  if (!tx.feePayer?.equals(p.entrant)) return "your wallet is not its fee payer";
  if (!tx.recentBlockhash) return "it has no recent blockhash";
  const cosign = tx.signatures.find((s) => s.publicKey.equals(relayer))?.signature;
  if (!cosign) return "the server's co-signature is missing";
  try {
    if (!tx.verifySignatures(false)) return "the server's co-signature is invalid";
  } catch {
    return "the server's co-signature is invalid";
  }
  return null;
}

/** remove_entrant(entrant, reason_hash): organizer only, until the deadline. Use reasonHash(text). */
export async function buildRemoveEntrantIx(
  program: Program,
  p: { organizer: PublicKey; draw: Pick2<"address">; entrant: PublicKey; reasonHash: Uint8Array },
) {
  if (p.reasonHash.length !== 32) throw new Error("reason_hash must be 32 bytes");
  return program.methods
    .removeEntrant(p.entrant, Array.from(p.reasonHash))
    .accountsPartial({ organizer: p.organizer, fairDraw: key(p.draw.address) })
    .instruction();
}

/**
 * commit_fair_draw(): locks the list at or after the deadline, and lowers
 * winners_wanted to the grants the vault can pay. No signer: whoever sends it
 * pays the fee.
 */
export async function buildCommitFairDrawIx(program: Program, p: { draw: Pick2<"address" | "vault"> }) {
  return program.methods
    .commitFairDraw()
    .accountsPartial({ fairDraw: key(p.draw.address), vault: key(p.draw.vault) })
    .instruction();
}

/** reveal_fair_draw(): picks the recipients from SlotHashes. No signer. */
export async function buildRevealFairDrawIx(program: Program, p: { draw: Pick2<"address"> }) {
  return program.methods
    .revealFairDraw()
    .accountsPartial({ fairDraw: key(p.draw.address), slotHashes: SYSVAR_SLOT_HASHES_PUBKEY })
    .instruction();
}

/** rearm_fair_draw(): a new target slot, only once the reveal window has passed. No signer. */
export async function buildRearmFairDrawIx(program: Program, p: { draw: Pick2<"address"> }) {
  return program.methods
    .rearmFairDraw()
    .accountsPartial({ fairDraw: key(p.draw.address), slotHashes: SYSVAR_SLOT_HASHES_PUBKEY })
    .instruction();
}

/**
 * pay_fair_winner(winner_index): pays recipient `winnerIndex` (pick order)
 * into ATA(recipient, mint), created if missing (rent paid by `payer`).
 */
export async function buildPayFairWinnerIx(
  program: Program,
  p: { payer: PublicKey; draw: DrawKeys & Pick2<"winners" | "entrants">; winnerIndex: number },
) {
  const entrant = p.draw.winners[p.winnerIndex];
  const wallet = entrant === undefined ? undefined : p.draw.entrants[entrant]?.wallet;
  if (!wallet) throw new Error(`No recipient at position ${p.winnerIndex}`);
  const mint = key(p.draw.mint);
  const winner = key(wallet);
  return program.methods
    .payFairWinner(p.winnerIndex)
    .accountsPartial({
      payer: p.payer,
      fairDraw: key(p.draw.address),
      mint,
      vault: key(p.draw.vault),
      winner,
      winnerTokenAccount: getAssociatedTokenAddressSync(mint, winner, true),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

/**
 * close_fair_draw(): organizer only, when fairCloseState allows it; the
 * vault's whole balance goes to ATA(organizer, mint).
 */
export async function buildCloseFairDrawIx(program: Program, p: { organizer: PublicKey; draw: DrawKeys }) {
  const mint = key(p.draw.mint);
  return program.methods
    .closeFairDraw()
    .accountsPartial({
      organizer: p.organizer,
      fairDraw: key(p.draw.address),
      mint,
      vault: key(p.draw.vault),
      organizerTokenAccount: getAssociatedTokenAddressSync(mint, p.organizer),
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

// ---------- JSON (API responses) ----------

/** A FairDraw as JSON: u64 values as decimal strings, byte arrays as hex. */
export type FairDrawJson = Omit<
  FairDrawView,
  "drawId" | "amountPerWinner" | "targetSlot" | "hashSlotA" | "hashSlotB" | "listHash" | "slotHashA" | "slotHashB" | "random"
> & {
  drawId: string;
  amountPerWinner: string;
  targetSlot: string;
  hashSlotA: string;
  hashSlotB: string;
  listHash: string;
  slotHashA: string;
  slotHashB: string;
  random: string;
};

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));

export function fairDrawToJson(d: FairDrawView): FairDrawJson {
  return {
    ...d,
    drawId: d.drawId.toString(),
    amountPerWinner: d.amountPerWinner.toString(),
    targetSlot: d.targetSlot.toString(),
    hashSlotA: d.hashSlotA.toString(),
    hashSlotB: d.hashSlotB.toString(),
    listHash: toHex(d.listHash),
    slotHashA: toHex(d.slotHashA),
    slotHashB: toHex(d.slotHashB),
    random: toHex(d.random),
  };
}

export function fairDrawFromJson(j: FairDrawJson): FairDrawView {
  return {
    ...j,
    drawId: BigInt(j.drawId),
    amountPerWinner: BigInt(j.amountPerWinner),
    targetSlot: BigInt(j.targetSlot),
    hashSlotA: BigInt(j.hashSlotA),
    hashSlotB: BigInt(j.hashSlotB),
    listHash: fromHex(j.listHash),
    slotHashA: fromHex(j.slotHashA),
    slotHashB: fromHex(j.slotHashB),
    random: fromHex(j.random),
  };
}
