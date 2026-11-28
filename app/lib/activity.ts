/**
 * The public "Live activity" feed (GET /api/activity): the program's recent
 * transactions, decoded from the Anchor events in their logs, so anyone can
 * see deposits, withdrawals, prizes funded (with the sponsor's name when its
 * memo gives one), draws started and finished, new circles, and Fair Grants.
 *
 * RPC use is strictly bounded per refresh: one getSignaturesForAddress on the
 * program id, then at most MAX_TX_PER_REFRESH transactions, in small batches
 * that stop at the first "too many requests". A confirmed transaction never
 * changes, so decoded ones are kept and later refreshes only fetch what is new.
 *
 * Amounts are shown as dollars, so an event with an amount is listed only when
 * it is the app's own test dollars (showsInFeed): anyone can create a circle or
 * a grant draw with a token they mint themselves.
 *
 * Items are plain JSON (amounts as decimal strings of USDC base units).
 */
import type { Connection, PublicKey } from "@solana/web3.js";
import { circlePath, cleanName } from "./circles";
import { VIA_WALLET } from "./constants";
import { formatUsdShort, shortAddress } from "./format";
import { sponsorNameOf, sponsorNamesFromSignatures } from "./sponsor";

/** Signatures read per refresh (one call). */
export const SIGNATURE_WINDOW = 30;
/** The most transactions fetched in one refresh. */
export const MAX_TX_PER_REFRESH = 20;
/** Items the API returns. */
export const FEED_LIMIT = 20;
/** Decoded transactions kept between refreshes. */
export const TX_CACHE_SIZE = 200;
/** Transactions per batch request: small, so a rate-limited RPC still lets most refreshes through. */
export const TX_BATCH_SIZE = 5;
/** Pause between two batch requests, to spread a refresh's requests out. */
export const BATCH_PAUSE_MS = 300;

export type FeedKind =
  | "deposit"
  | "withdraw"
  | "prize_funded"
  | "prize_topped_up"
  | "draw_started"
  | "draw_completed"
  | "draw_postponed"
  | "circle_created"
  | "grant_created"
  | "grant_funded"
  | "grant_applied"
  | "grant_removed"
  | "grant_locked"
  | "grant_rearmed"
  | "grant_picked"
  | "grant_paid"
  | "grant_closed";

export type CircleRef = { address: string; poolId: string; name: string };

/** What the feed may show as dollars: the app's test-dollar mint, and the prize circles that use it. */
export type FeedScope = {
  /** NEXT_PUBLIC_USDC_MINT (base58). */
  mint: string;
  /** The circles that use `mint`, by Pool address. */
  circles: ReadonlyMap<string, CircleRef>;
};

/** What one event says, before the transaction's circle and sponsor are attached. */
export type EventFields = {
  kind: FeedKind;
  /** USDC base units as a decimal string. */
  amount: string | null;
  /** The saver, funder, winner, applicant or organizer. */
  wallet: string | null;
  round: number | null;
  /** How a deposit arrived (`Deposited.via`): 0 wallet, 1 server credit, 2 deposit box. */
  via: number | null;
  /** Grants: how many grants, applicants or recipients. */
  count: number | null;
};

export type FeedItem = EventFields & {
  id: string;
  signature: string;
  /** Unix seconds; null when the RPC does not know it. */
  blockTime: number | null;
  /** The sponsor's public name, from the transaction's "LuckySave sponsor: <name>" memo. Not verified. */
  sponsor: string | null;
  /** The prize circle the transaction touched, when it is one of the app's (FeedScope.circles). */
  circle: CircleRef | null;
};

// ---------- decoding events ----------

type Data = Record<string, unknown>;

function get(data: Data, ...names: string[]): unknown {
  for (const n of names) if (data[n] !== undefined) return data[n];
  return undefined;
}

function key(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && typeof (v as { toBase58?: unknown }).toBase58 === "function") {
    return (v as { toBase58(): string }).toBase58();
  }
  return null;
}

/** u64 (BN, bigint, number or string) as a decimal string. */
function amount(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = typeof v === "object" ? String((v as { toString(): string }).toString()) : String(v);
  return /^\d{1,30}$/.test(s) ? s.replace(/^0+(?=\d)/, "") : null;
}

function int(v: unknown): number | null {
  const s = amount(v);
  if (s === null) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

const fields = (kind: FeedKind, f: Partial<Omit<EventFields, "kind">> = {}): EventFields => ({
  kind,
  amount: f.amount ?? null,
  wallet: f.wallet ?? null,
  round: f.round ?? null,
  via: f.via ?? null,
  count: f.count ?? null,
});

/** One decoded Anchor event as feed fields; null for an event the feed does not show. */
export function eventFields(name: string, raw: unknown): EventFields | null {
  const d = (raw && typeof raw === "object" ? raw : {}) as Data;
  switch (name.replace(/_/g, "").toLowerCase()) {
    case "deposited":
      return fields("deposit", { wallet: key(d.owner), amount: amount(d.amount), via: int(d.via) });
    case "withdrawn":
      return fields("withdraw", { wallet: key(d.owner), amount: amount(d.amount) });
    case "prizefunded":
      return fields("prize_funded", { wallet: key(d.funder), amount: amount(d.amount) });
    case "unallocatedswept":
      return fields("prize_topped_up", { wallet: key(d.by), amount: amount(d.amount) });
    case "drawstarted":
      return fields("draw_started", { round: int(get(d, "roundNext", "round_next")) });
    case "drawcompleted":
      return fields("draw_completed", { round: int(d.round), wallet: key(d.winner), amount: amount(d.prize) });
    case "drawpostponed":
      return fields("draw_postponed", { round: int(get(d, "roundNext", "round_next")) });
    case "fairdrawcreated":
      return fields("grant_created", {
        wallet: key(d.organizer),
        amount: amount(get(d, "amountPerWinner", "amount_per_winner")),
        count: int(get(d, "winnersWanted", "winners_wanted")),
      });
    case "fairdrawfunded":
      return fields("grant_funded", { wallet: key(d.funder), amount: amount(d.amount) });
    case "fairentered":
      return fields("grant_applied", { wallet: key(d.entrant), count: int(d.entrants) });
    case "entrantremoved":
      return fields("grant_removed", { wallet: key(d.entrant), count: int(d.entrants) });
    case "fairdrawcommitted":
      // Emitted by the lock (rearms 0) and again by each re-arm (rearms 1, 2, ...): only the first is a lock.
      return (int(d.rearms) ?? 0) > 0
        ? fields("grant_rearmed", { count: int(d.rearms) })
        : fields("grant_locked", { count: int(d.entrants) });
    case "fairdrawrevealed":
      return fields("grant_picked", { count: Array.isArray(d.wallets) ? d.wallets.length : null });
    case "fairwinnerpaid":
      return fields("grant_paid", { wallet: key(d.wallet), amount: amount(d.amount) });
    case "fairdrawclosed":
      return fields("grant_closed", { wallet: key(d.organizer), amount: amount(d.reclaimed) });
    default:
      return null;
  }
}

/** Anchor's EventParser, or anything that reads events out of a transaction's logs the same way. */
export type EventLogParser = { parseLogs(logs: string[]): Iterable<{ name: string; data: unknown }> };

const INVOKE = /^Program (\w+) invoke \[\d+\]$/;

/**
 * `initialize_pool` emits no event, but Anchor logs the instruction name while
 * the program runs: a "Program log: Instruction: InitializePool" line whose
 * nearest "invoke" above it is this program.
 */
export function createsCircle(logs: readonly string[], programId: string): boolean {
  let current: string | null = null;
  for (const line of logs) {
    const invoke = INVOKE.exec(line);
    if (invoke) current = invoke[1];
    else if (line === "Program log: Instruction: InitializePool" && current === programId) return true;
  }
  return false;
}

/** The feed fields of every event in a transaction's logs, in log order. Undecodable lines are skipped. */
export function eventsFromLogs(logs: readonly string[], parser: EventLogParser, programId: string): EventFields[] {
  const out: EventFields[] = [];
  if (createsCircle(logs, programId)) out.push(fields("circle_created"));
  try {
    for (const event of parser.parseLogs([...logs])) {
      const f = eventFields(event.name, event.data);
      if (f) out.push(f);
    }
  } catch {
    // A log line this IDL cannot decode (an older or newer program build) must not hide the rest of the feed.
  }
  return out;
}

// ---------- building the feed ----------

/** A decoded transaction, kept between refreshes. */
export type CachedTx = {
  blockTime: number | null;
  events: EventFields[];
  /** Every account the transaction names (base58). */
  keys: string[];
  /** The mints of the token accounts it touched (from its token balances). */
  mints: string[];
};
export type TxCache = Map<string, CachedTx>;

/** Events whose amount is a prize circle's money. */
const CIRCLE_MONEY: ReadonlySet<FeedKind> = new Set<FeedKind>(["deposit", "withdraw", "prize_funded", "prize_topped_up", "draw_completed"]);
/** Grant events with an amount. Their instructions all take the grant draw's mint as an account. */
const GRANT_MONEY: ReadonlySet<FeedKind> = new Set<FeedKind>(["grant_created", "grant_funded", "grant_paid", "grant_closed"]);

/**
 * Whether the feed lists an event of this transaction. An event without an
 * amount always shows. One with an amount must be the app's test dollars: the
 * transaction may touch no token of another mint, and it must touch one of
 * the app's circles (`circle`, for a circle's money) or name the app's mint
 * (for a grant's).
 */
export function showsInFeed(
  kind: FeedKind,
  tx: Pick<CachedTx, "keys" | "mints">,
  scope: Pick<FeedScope, "mint">,
  circle: CircleRef | null,
): boolean {
  const circleMoney = CIRCLE_MONEY.has(kind);
  if (!circleMoney && !GRANT_MONEY.has(kind)) return true;
  if (tx.mints.some((m) => m !== scope.mint)) return false;
  return circleMoney ? circle !== null : tx.keys.includes(scope.mint);
}

type SignatureInfo = { signature: string; err: unknown; memo?: string | null; blockTime?: number | null };

/**
 * Feed items, newest first, for the signatures in `sigs` (as the RPC returns
 * them, newest first) whose transactions are in `cache`. Each item gets the
 * circle its transaction touched and, for money given to a prize, the
 * sponsor's name from the memo. Events with an amount in anything but the
 * app's test dollars are left out (showsInFeed).
 */
export function buildFeed(
  sigs: readonly SignatureInfo[],
  cache: ReadonlyMap<string, CachedTx>,
  scope: FeedScope,
  limit = FEED_LIMIT,
): FeedItem[] {
  const { circles } = scope;
  const sponsors = sponsorNamesFromSignatures(sigs);
  const items: FeedItem[] = [];
  for (const sig of sigs) {
    if (sig.err) continue;
    const tx = cache.get(sig.signature);
    if (!tx) continue;
    const circleKey = tx.keys.find((k) => circles.has(k));
    const circle = circleKey ? (circles.get(circleKey) ?? null) : null;
    const blockTime = tx.blockTime ?? sig.blockTime ?? null;
    // Newest first within the transaction too: its events happened in log order.
    for (let i = tx.events.length - 1; i >= 0; i--) {
      const e = tx.events[i];
      if (!showsInFeed(e.kind, tx, scope, circle)) continue;
      const funded = e.kind === "prize_funded" || e.kind === "grant_funded";
      items.push({
        ...e,
        id: `${sig.signature}:${i}`,
        signature: sig.signature,
        blockTime,
        sponsor: funded ? sponsorNameOf(sponsors, sig.signature) : null,
        circle,
      });
      if (items.length >= limit) return items;
    }
  }
  return items;
}

// ---------- reading the chain ----------

type ActivityConnection = Pick<Connection, "getSignaturesForAddress" | "getTransactions" | "getTransaction">;
type Tx = Awaited<ReturnType<Connection["getTransactions"]>>[number];

const TX_CONFIG = { maxSupportedTransactionVersion: 0, commitment: "confirmed" } as const;

/** An RPC "slow down" answer (HTTP 429). */
export function isRateLimited(err: unknown): boolean {
  return /\b429\b|too many requests/i.test(err instanceof Error ? err.message : String(err));
}

/**
 * Transactions by signature, newest first, in small batches one after the
 * other. A rate-limited answer stops the refresh with what it already has
 * (the rest comes on the next one); an RPC that refuses batches gets single
 * requests, a few at a time.
 *
 * Each transaction is matched by its own signature, never by its position:
 * the RPC may answer a batch in any order (JSON-RPC matches by id, and
 * web3.js returns the answers as they come).
 */
async function fetchTransactions(
  connection: ActivityConnection,
  signatures: string[],
  pauseMs: number,
): Promise<Map<string, NonNullable<Tx>>> {
  const wanted = new Set(signatures);
  const found = new Map<string, NonNullable<Tx>>();
  const keep = (txs: readonly Tx[]) => {
    for (const tx of txs) {
      const signature = tx?.transaction.signatures[0];
      if (tx && signature && wanted.has(signature)) found.set(signature, tx);
    }
  };
  let batches = true;
  let limited = false;
  for (let i = 0; i < signatures.length && !limited; i += TX_BATCH_SIZE) {
    const chunk = signatures.slice(i, i + TX_BATCH_SIZE);
    if (i > 0 && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    try {
      if (!batches) throw new Error("batches refused");
      keep(await connection.getTransactions(chunk, TX_CONFIG));
    } catch (err) {
      if (isRateLimited(err)) break;
      batches = false;
      const singles = await Promise.allSettled(chunk.map((s) => connection.getTransaction(s, TX_CONFIG)));
      keep(singles.map((r) => (r.status === "fulfilled" ? r.value : null)));
      limited = singles.some((r) => r.status === "rejected" && isRateLimited(r.reason));
    }
  }
  return found;
}

function accountKeys(tx: NonNullable<Tx>): string[] {
  const loaded = tx.meta?.loadedAddresses;
  return [...tx.transaction.message.staticAccountKeys, ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])].map((k) =>
    k.toBase58(),
  );
}

/** The mints of every token account in the transaction's balances, before and after. */
function tokenMints(tx: NonNullable<Tx>): string[] {
  const balances = [...(tx.meta?.preTokenBalances ?? []), ...(tx.meta?.postTokenBalances ?? [])];
  return [...new Set(balances.map((b) => b.mint))];
}

export type ActivityDeps = {
  connection: ActivityConnection;
  programId: PublicKey;
  parser: EventLogParser;
  /** The app's test-dollar mint (base58). */
  mint: string;
  /** The prize circles that use it, by Pool address. */
  circles: ReadonlyMap<string, CircleRef>;
  cache: TxCache;
  limit?: number;
  /** Pause between batch requests (BATCH_PAUSE_MS by default). */
  pauseMs?: number;
};

/**
 * The newest program activity: one getSignaturesForAddress call, then at most
 * MAX_TX_PER_REFRESH transactions not decoded before, in batches of
 * TX_BATCH_SIZE.
 */
export async function fetchActivityFeed(deps: ActivityDeps): Promise<FeedItem[]> {
  const { connection, programId, parser, circles, mint, cache } = deps;
  const sigs = await connection.getSignaturesForAddress(programId, { limit: SIGNATURE_WINDOW }, "confirmed");
  const ok = sigs.filter((s) => !s.err);
  const missing = ok.filter((s) => !cache.has(s.signature)).slice(0, MAX_TX_PER_REFRESH);
  if (missing.length > 0) {
    const program = programId.toBase58();
    const txs = await fetchTransactions(
      connection,
      missing.map((s) => s.signature),
      deps.pauseMs ?? BATCH_PAUSE_MS,
    );
    // A transaction not found yet (an RPC node a moment behind) is asked for again on the next refresh.
    for (const [signature, tx] of txs) {
      cache.set(signature, {
        blockTime: tx.blockTime ?? null,
        events: eventsFromLogs(tx.meta?.logMessages ?? [], parser, program),
        keys: accountKeys(tx),
        mints: tokenMints(tx),
      });
    }
  }
  if (cache.size > TX_CACHE_SIZE) {
    const keep = new Set(ok.map((s) => s.signature));
    for (const sig of cache.keys()) if (!keep.has(sig)) cache.delete(sig);
  }
  return buildFeed(ok, cache, { mint, circles }, deps.limit ?? FEED_LIMIT);
}

// ---------- reading the API answer (browser) ----------

const KINDS = new Set<FeedKind>([
  "deposit",
  "withdraw",
  "prize_funded",
  "prize_topped_up",
  "draw_started",
  "draw_completed",
  "draw_postponed",
  "circle_created",
  "grant_created",
  "grant_funded",
  "grant_applied",
  "grant_removed",
  "grant_locked",
  "grant_rearmed",
  "grant_picked",
  "grant_paid",
  "grant_closed",
]);

const optString = (v: unknown) => (typeof v === "string" ? v : null);
const optInt = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

/** The items of an API answer; malformed ones are dropped instead of breaking the list. */
export function feedFromJson(raw: unknown): FeedItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r): FeedItem[] => {
    if (!r || typeof r !== "object") return [];
    const o = r as Data;
    if (typeof o.id !== "string" || typeof o.signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,90}$/.test(o.signature)) return [];
    if (typeof o.kind !== "string" || !KINDS.has(o.kind as FeedKind)) return [];
    const c = o.circle as Data | null | undefined;
    const circle =
      c && typeof c === "object" && typeof c.address === "string" && typeof c.poolId === "string" && typeof c.name === "string"
        ? { address: c.address, poolId: c.poolId, name: c.name }
        : null;
    const amountStr = optString(o.amount);
    return [
      {
        id: o.id,
        signature: o.signature,
        kind: o.kind as FeedKind,
        blockTime: optInt(o.blockTime),
        amount: amountStr && /^\d{1,30}$/.test(amountStr) ? amountStr : null,
        wallet: optString(o.wallet),
        round: optInt(o.round),
        via: optInt(o.via),
        count: optInt(o.count),
        sponsor: optString(o.sponsor),
        circle,
      },
    ];
  });
}

// ---------- words ----------

export type FeedTone = "in" | "out" | "win" | "gift" | "neutral";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The circle's display name (cleaned), or "Circle #<id>". Chosen by its creator, not verified. */
export function feedCircleName(circle: CircleRef): string {
  return cleanName(circle.name) || `Circle #${circle.poolId}`;
}

/** What a feed row says, in plain words, and its amount ("+$2", "$1.50"). */
export function describeFeedItem(item: FeedItem): { title: string; amount: string | null; tone: FeedTone } {
  const money = item.amount === null ? null : formatUsdShort(BigInt(item.amount));
  const who = item.wallet ? shortAddress(item.wallet) : "a saver";
  const sponsor = item.sponsor ? cleanName(item.sponsor) : "";
  switch (item.kind) {
    case "deposit":
      return {
        title: item.via === VIA_WALLET ? "Saved from a wallet" : "Saved with Google sign-in",
        amount: money && `+${money}`,
        tone: "in",
      };
    case "withdraw":
      return { title: "Withdrew to their own account", amount: money && `-${money}`, tone: "out" };
    case "prize_funded":
      return { title: sponsor ? `${sponsor} added to the prize` : "A sponsor added to the prize", amount: money, tone: "gift" };
    case "prize_topped_up":
      return { title: "Money no saver owns was added to the prize", amount: money, tone: "gift" };
    case "draw_started":
      return { title: item.round === null ? "A draw started" : `Draw #${item.round} started`, amount: null, tone: "neutral" };
    case "draw_completed":
      return {
        title: item.round === null ? `${who} won a draw` : `${who} won draw #${item.round}`,
        amount: money && `+${money}`,
        tone: "win",
      };
    case "draw_postponed":
      return { title: "Draw postponed: all savings now count", amount: null, tone: "neutral" };
    case "circle_created":
      return { title: item.circle ? `New circle: ${feedCircleName(item.circle)}` : "A new prize circle", amount: null, tone: "neutral" };
    case "grant_created":
      return {
        title:
          item.count === null
            ? "Fair Grants draw opened"
            : item.amount !== null && item.amount !== "0"
              ? `Fair Grants: ${plural(item.count, "grant", "grants")} of ${money} opened`
              : `Fair Grants: ${plural(item.count, "place", "places")} opened`,
        amount: null,
        tone: "neutral",
      };
    case "grant_funded":
      return { title: sponsor ? `${sponsor} funded Fair Grants` : "Fair Grants funded", amount: money, tone: "gift" };
    case "grant_applied":
      return { title: "Someone applied for Fair Grants", amount: null, tone: "neutral" };
    case "grant_removed":
      return { title: "An applicant was removed by the organizer", amount: null, tone: "neutral" };
    case "grant_locked":
      return {
        title: item.count === null ? "Fair Grants list locked" : `Fair Grants list locked: ${plural(item.count, "applicant", "applicants")}`,
        amount: null,
        tone: "neutral",
      };
    case "grant_rearmed":
      return {
        title: "Fair Grants draw re-armed with new blocks: the pick wasn't sent in time",
        amount: null,
        tone: "neutral",
      };
    case "grant_picked":
      return {
        title: item.count === null ? "Fair Grants recipients picked" : `Fair Grants: ${plural(item.count, "recipient", "recipients")} picked`,
        amount: null,
        tone: "win",
      };
    case "grant_paid":
      return { title: `Grant paid to ${who}`, amount: money, tone: "win" };
    case "grant_closed":
      return { title: "Fair Grants draw closed", amount: null, tone: "neutral" };
  }
}

/** The page that verifies a finished draw: /draws/<round> for the featured circle, else /c/<id>/draws/<round>. */
export function feedDrawPath(item: Pick<FeedItem, "kind" | "round" | "circle">, featuredPoolId: string): string | null {
  if (item.kind !== "draw_completed" || item.round === null || !item.circle) return null;
  return item.circle.poolId === featuredPoolId ? `/draws/${item.round}` : `${circlePath(item.circle.poolId)}/draws/${item.round}`;
}
