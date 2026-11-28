/**
 * Sponsor-funded prizes (docs/SPEC.md `fund_prize`). Anyone can add to a
 * circle's prize pot, so employers, communities and brands can fund prizes
 * while savers' deposits are never used for prizes.
 *
 * A sponsor may sign the gift with a public name. The app then adds an SPL
 * Memo instruction, "LuckySave sponsor: <name>", to the same transaction as
 * `fund_prize`, so the name is recorded on chain next to the amount and
 * anyone can read it back from the circle's history. The RPC returns each
 * transaction's memos with its signature (`getSignaturesForAddress`), so
 * reading the names costs one request on top of the circle's activity.
 *
 * Sponsor names, like circle names, are chosen by whoever pays and are not
 * verified: they are cleaned of invisible characters and shown as plain text,
 * next to the paying wallet. Browser-safe.
 */
import { Buffer } from "buffer";
import { PublicKey, TransactionInstruction, type Connection } from "@solana/web3.js";
import { cleanName } from "./circles";
import type { ActivityItem } from "./program";

/** SPL Memo v2. */
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
/** What every LuckySave sponsor memo starts with. */
export const SPONSOR_MEMO_PREFIX = "LuckySave sponsor: ";
/** Longest sponsor name, in characters (Unicode code points). */
export const MAX_SPONSOR_NAME_CHARS = 32;
/** Signatures read for the names: at least as many as the circle activity the app decodes (30). */
export const SPONSOR_NAME_WINDOW = 50;

/** The one-line pitch, shared by the sponsor form and the circle page. */
export const SPONSOR_PITCH = "Employers, communities and brands fund prizes, while savers' deposits are never used for prizes.";

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

// ---------- names and memos ----------

export type SponsorNameCheck = { ok: true; name: string | null } | { ok: false; error: string };

/**
 * An optional sponsor name: cleaned like a circle name (invisible and bidi
 * characters dropped, spaces collapsed), then at most 32 characters. Empty
 * means anonymous (`name: null`).
 */
export function checkSponsorName(raw: string): SponsorNameCheck {
  const name = cleanName(raw);
  if (!name) return { ok: true, name: null };
  if (Array.from(name).length > MAX_SPONSOR_NAME_CHARS) {
    return { ok: false, error: `Use up to ${MAX_SPONSOR_NAME_CHARS} characters for the sponsor name.` };
  }
  return { ok: true, name };
}

/** "LuckySave sponsor: Acme Coffee". */
export function sponsorMemo(name: string): string {
  return `${SPONSOR_MEMO_PREFIX}${name}`;
}

/**
 * The SPL Memo instruction that names the sponsor. It goes in the same
 * transaction as `fund_prize`. With `signer` (the funder), the memo program
 * also checks that this wallet signed, so the name is attested by the payer.
 */
export function buildSponsorMemoIx(name: string, signer?: PublicKey): TransactionInstruction {
  const check = checkSponsorName(name);
  if (!check.ok) throw new Error(check.error);
  if (!check.name) throw new Error("A sponsor memo needs a name.");
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: signer ? [{ pubkey: signer, isSigner: true, isWritable: false }] : [],
    data: Buffer.from(utf8.encode(sponsorMemo(check.name))),
  });
}

/**
 * The sponsor name in a memo, or null when the memo is not a LuckySave sponsor
 * memo. Anyone can write such a memo, so the name is cleaned, and one longer
 * than the app allows is cut to 32 characters plus "…".
 */
export function parseSponsorMemo(memo: string): string | null {
  if (!memo.startsWith(SPONSOR_MEMO_PREFIX)) return null;
  const name = cleanName(memo.slice(SPONSOR_MEMO_PREFIX.length));
  if (!name) return null;
  const chars = Array.from(name);
  return chars.length > MAX_SPONSOR_NAME_CHARS ? `${chars.slice(0, MAX_SPONSOR_NAME_CHARS).join("").trimEnd()}…` : name;
}

/**
 * The memos of a transaction, from the `memo` field of `getSignaturesForAddress`:
 * the RPC writes each memo as "[<byte length>] <text>" and joins several with
 * "; ". Lengths count UTF-8 bytes, so a memo that contains "; " is still read
 * whole. Anything that does not follow the format ends the list.
 */
export function memosFromRpcField(field: string | null | undefined): string[] {
  if (!field) return [];
  const bytes = utf8.encode(field);
  const memos: string[] = [];
  let i = 0;
  while (i < bytes.length) {
    if (bytes[i] !== 0x5b) break; // "["
    let j = i + 1;
    let length = 0;
    while (j < bytes.length && j - i <= 6 && bytes[j] >= 0x30 && bytes[j] <= 0x39) length = length * 10 + (bytes[j++] - 0x30);
    if (j === i + 1 || bytes[j] !== 0x5d || bytes[j + 1] !== 0x20) break; // "] "
    const start = j + 2;
    const end = start + length;
    if (end > bytes.length) break;
    memos.push(utf8Decoder.decode(bytes.subarray(start, end)));
    i = end;
    if (i < bytes.length) {
      if (bytes[i] !== 0x3b || bytes[i + 1] !== 0x20) break; // "; "
      i += 2;
    }
  }
  return memos;
}

type SignatureMemo = { signature: string; memo?: string | null; err?: unknown };

/**
 * Sponsor names by transaction signature. A plain object, not a Map: SWR
 * compares fetched data with `dequal`, which sees every two Maps as equal, so
 * a Map would never refresh.
 */
export type SponsorNames = Readonly<Record<string, string>>;

/** The sponsor name of a transaction, if it has one. */
export function sponsorNameOf(names: SponsorNames, signature: string): string | null {
  return Object.prototype.hasOwnProperty.call(names, signature) ? names[signature] : null;
}

/** Sponsor names by transaction signature, from signature infos (failed transactions are skipped). */
export function sponsorNamesFromSignatures(sigs: readonly SignatureMemo[]): SponsorNames {
  const names: Record<string, string> = {};
  for (const s of sigs) {
    if (s.err) continue;
    for (const memo of memosFromRpcField(s.memo)) {
      const name = parseSponsorMemo(memo);
      if (name) {
        names[s.signature] = name;
        break;
      }
    }
  }
  return names;
}

/** The sponsor names in a circle's recent transactions: one `getSignaturesForAddress` call. */
export async function fetchSponsorNames(
  connection: Pick<Connection, "getSignaturesForAddress">,
  pool: PublicKey,
  limit = SPONSOR_NAME_WINDOW,
): Promise<SponsorNames> {
  const sigs = await connection.getSignaturesForAddress(pool, { limit }, "confirmed");
  return sponsorNamesFromSignatures(sigs);
}

// ---------- demo mode ----------

const demoNames = new Map<string, string>();

/** Demo mode keeps sponsor names in this tab, like the rest of the demo chain. */
export function rememberDemoSponsorName(signature: string, name: string) {
  demoNames.set(signature, name);
}

export async function demoSponsorNames(): Promise<SponsorNames> {
  return Object.fromEntries(demoNames);
}

// ---------- history ----------

export type Sponsorship = {
  id: string;
  signature: string;
  blockTime: number | null;
  funder: string;
  amount: bigint;
  /** The public name from the memo; null for an anonymous gift. */
  name: string | null;
  /** The completed draw whose prize included this money; null while it waits for the next draw. */
  round: number | null;
};

export type SponsorHistory = {
  /** Gifts since the last completed draw: the prize being built now. Oldest first. */
  current: Sponsorship[];
  /** Every gift found, newest first. */
  recent: Sponsorship[];
};

/**
 * Who funded which prize, from a circle's decoded activity (newest transaction
 * first, as `fetchActivity` returns it) and the sponsor names by signature.
 * Walking the transactions from the oldest, money funded before a draw went to
 * that draw's prize (`draw` pays out the whole pot, including gifts made while
 * it was running); whatever came after the last draw is the current prize.
 */
export function sponsorHistory(activity: readonly ActivityItem[], names: SponsorNames): SponsorHistory {
  // Group by transaction, keeping each transaction's events in log order.
  const txs: ActivityItem[][] = [];
  for (const item of activity) {
    const last = txs[txs.length - 1];
    if (last && last[0].signature === item.signature) last.push(item);
    else txs.push([item]);
  }
  const all: Sponsorship[] = [];
  let open: Sponsorship[] = [];
  for (let t = txs.length - 1; t >= 0; t--) {
    for (const item of txs[t]) {
      if (item.kind === "prize_funded" && item.owner && item.amount !== undefined) {
        const gift: Sponsorship = {
          id: item.id,
          signature: item.signature,
          blockTime: item.blockTime,
          funder: item.owner,
          amount: item.amount,
          name: sponsorNameOf(names, item.signature),
          round: null,
        };
        open.push(gift);
        all.push(gift);
      } else if (item.kind === "draw_completed" && item.round !== undefined) {
        for (const gift of open) gift.round = item.round;
        open = [];
      }
    }
  }
  return { current: open, recent: all.reverse() };
}

// ---------- labels ----------

export type SponsorKind = "named" | "app" | "creator" | "anonymous";
export type SponsorLabel = { kind: SponsorKind; label: string };
/** Keys that need no memo to be recognised: the app's own devnet sponsor and the circle's creator. */
export type SponsorContext = { appSponsor?: string | null; creator?: string | null };

/** Who to thank: the memo's name, else a known key, else "an anonymous sponsor". */
export function sponsorLabel(gift: Pick<Sponsorship, "name" | "funder">, ctx: SponsorContext = {}): SponsorLabel {
  if (gift.name) return { kind: "named", label: gift.name };
  if (ctx.appSponsor && gift.funder === ctx.appSponsor) return { kind: "app", label: "LuckySave's devnet sponsor" };
  if (ctx.creator && gift.funder === ctx.creator) return { kind: "creator", label: "the circle's creator" };
  return { kind: "anonymous", label: "an anonymous sponsor" };
}

export type SponsorGroup = SponsorLabel & { funder: string; amount: bigint; count: number };

/**
 * Gifts added up per sponsor (the same name from two wallets stays two
 * sponsors): named sponsors first, so the people who signed their gift are
 * the ones thanked, then the largest amounts.
 */
export function groupSponsors(gifts: readonly Sponsorship[], ctx: SponsorContext = {}): SponsorGroup[] {
  const groups = new Map<string, SponsorGroup>();
  for (const gift of gifts) {
    const label = sponsorLabel(gift, ctx);
    const key = `${gift.funder}|${label.kind}|${label.label}`;
    const group = groups.get(key);
    if (group) {
      group.amount += gift.amount;
      group.count += 1;
    } else {
      groups.set(key, { ...label, funder: gift.funder, amount: gift.amount, count: 1 });
    }
  }
  const named = (g: SponsorGroup) => (g.kind === "named" ? 0 : 1);
  return [...groups.values()].sort((a, b) => named(a) - named(b) || (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1));
}

/** Upper-cases the first letter, for a label that starts a line ("The circle's creator"). */
export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
