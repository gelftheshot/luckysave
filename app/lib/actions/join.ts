/**
 * The "join a circle" Solana Action (blink), framework-agnostic so it can be
 * unit-tested with a fake Connection. app/api/actions/join/route.ts wires it up.
 *
 *   GET  /api/actions/join?pool=<u64>               -> ActionGetResponse with live stats
 *   POST /api/actions/join?pool=<u64>&amount=<usdc>  { account } -> unsigned `deposit` transaction
 *
 * The transaction is the program's own `deposit` instruction signed by the
 * saver (owner = fee payer = account), so a blink saver is a normal wallet
 * saver: only they can withdraw, and only to their own token account. That is
 * why the blink can serve any circle (docs/SPEC.md "Prize circles": wallet
 * savers are safe in any circle).
 */
import type { AccountClient } from "@anchor-lang/core";
import {
  createPostResponse,
  type ActionGetResponse,
  type ActionPostRequest,
  type CompletedAction,
  type LinkedAction,
} from "@solana/actions";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LAMPORTS_PER_SOL, PublicKey, Transaction, type Connection } from "@solana/web3.js";
import { config, isMockMode } from "../config";
import { USDC_DECIMALS, USDC_UNIT } from "../constants";
import { baseToDecimal, formatCountdown, formatUsd, shortAddress } from "../format";
import { demoPool } from "../mock";
import { findPoolPda } from "../pda";
import { buildDepositIx, getProgram, IDL, PROGRAM_ID, toPoolView, type PoolView } from "../program";
import { actionError, actionJson, requestOrigin, SHORT_CACHE } from "./spec";
import { blinkApiUrl } from "./urls";

// ---------- rules shared with the program ----------

/** A constant from the synced IDL, so the blink follows the deployed program. */
function idlConstant(name: string, fallback: bigint): bigint {
  const raw = IDL.constants?.find((c) => c.name === name)?.value;
  try {
    return raw ? BigInt(raw) : fallback;
  } catch {
    return fallback;
  }
}

/** Smallest deposit the program accepts: 1 USDC (docs/SPEC.md MIN_DEPOSIT). */
export const MIN_DEPOSIT_BASE = idlConstant("MIN_DEPOSIT", BigInt(1_000_000));
export const MAX_SAVERS_PER_POOL = Number(idlConstant("MAX_SAVERS", BigInt(64)));
/** The fee payer must keep its rent-exempt minimum (~0.00089 SOL) after paying the fee. */
export const MIN_FEE_LAMPORTS = Math.round(0.001 * LAMPORTS_PER_SOL);
/** Image served from app/public. */
export const BLINK_ICON_PATH = "/blinks/luckysave-join.png";

const U64_MAX = BigInt("18446744073709551615");
const PRESET_AMOUNTS = [1, 5];

export type JoinDeps = {
  connection: Connection;
  /** Defaults to the env: demo mode when NEXT_PUBLIC_PROGRAM_ID or NEXT_PUBLIC_POOL_ID is missing. */
  mockMode?: boolean;
  /** Defaults to NEXT_PUBLIC_POOL_ID. */
  defaultPoolId?: bigint;
  /** Unix seconds (for tests). */
  nowSecs?: number;
};

// ---------- parsing ----------

/** `?pool=` as a u64. A missing value means the default circle; anything else invalid is null. */
export function parsePoolId(raw: string | null, fallback: bigint = config.poolId): bigint | null {
  if (raw === null || raw.trim() === "") return fallback;
  const value = raw.trim();
  if (!/^\d{1,20}$/.test(value)) return null;
  const n = BigInt(value);
  return n <= U64_MAX ? n : null;
}

/**
 * A USDC amount like "5", "2.5" or "$10" in base units (6 decimals). Commas
 * are rejected on purpose: "2,5" could mean 2.5 or 25.
 */
export function parseUsdcAmount(raw: unknown): bigint | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const value = String(raw).trim().replace(/^\$/, "");
  if (!/^\d{1,13}(\.\d+)?$/.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  if (frac.length > USDC_DECIMALS) return null;
  return BigInt(whole) * USDC_UNIT + BigInt(frac.padEnd(USDC_DECIMALS, "0"));
}

/**
 * A creator-chosen circle name as one line of plain text. Names are neither
 * unique nor verified (SPEC "Prize circles"), so drop control, zero-width and
 * bidi-override characters that could make one name look like another.
 */
export function cleanCircleName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const visible = Array.from(raw, (ch) => (isInvisible(ch.codePointAt(0) ?? 0) ? " " : ch)).join("");
  return visible.replace(/\s+/g, " ").trim() || null;
}

/** Control characters, zero-width spaces, bidi marks/overrides/isolates and the BOM. */
function isInvisible(cp: number): boolean {
  return (
    cp < 0x20 ||
    (cp >= 0x7f && cp <= 0x9f) ||
    cp === 0x200b ||
    cp === 0x200e ||
    cp === 0x200f ||
    (cp >= 0x2028 && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x206f) ||
    cp === 0xfeff
  );
}

/** "Family Fund (Circle #7)", or "LuckySave Circle #7" for a circle without a name. */
export function circleLabel(poolId: bigint, name: string | null): string {
  return name ? `${name} (Circle #${poolId})` : `LuckySave Circle #${poolId}`;
}

/** 5_000_000n -> "5", 2_500_000n -> "2.5" (for "... USDC" text). */
const usdc = (base: bigint) => baseToDecimal(base);

function poolAddress(poolId: bigint): PublicKey {
  return findPoolPda(PROGRAM_ID, poolId);
}

function countsFrom(pool: PoolView): string {
  // docs/SPEC.md "fresh": money added since the last draw has no weight until the next draw completes,
  // except before the first draw (round 0).
  return pool.round === 0 ? "Savings added now count in the first draw." : "New savings count from the draw after next.";
}

// ---------- loading a circle ----------

export type Circle = { pool: PoolView; name: string | null; creator: string | null };

/** The Pool account plus the fields PoolView does not carry (name, creator). Null when it does not exist. */
export async function loadCircle(connection: Connection, poolId: bigint): Promise<Circle | null> {
  const address = poolAddress(poolId);
  const accounts = getProgram(connection).account as unknown as Record<string, AccountClient>;
  const raw = await accounts.pool.fetchNullable(address);
  if (!raw) return null;
  const extras = raw as { name?: unknown; creator?: unknown };
  return {
    pool: toPoolView(address, raw as Parameters<typeof toPoolView>[1]),
    name: cleanCircleName(extras.name),
    creator: extras.creator instanceof PublicKey ? extras.creator.toBase58() : null,
  };
}

// ---------- GET ----------

export function describeCircle(circle: Circle, poolId: bigint, nowSecs: number): string {
  const { pool } = circle;
  const savers = pool.savers.length;
  const next =
    pool.status === "drawing"
      ? "drawing now"
      : pool.nextDrawAt <= nowSecs
        ? "next draw any minute"
        : `next draw in ${formatCountdown(pool.nextDrawAt - nowSecs)}`;
  const stats = [
    `Prize pot ${formatUsd(pool.prizePot)}`,
    `${formatUsd(pool.totalPrincipal)} saved by ${savers} saver${savers === 1 ? "" : "s"}`,
    next,
  ].join(" · ");
  const owner = circle.creator ? ` Circle #${poolId}, created by ${shortAddress(circle.creator)}.` : "";
  const unverified = circle.name && poolId !== config.poolId ? " Circle names are chosen by their creators." : "";
  return (
    `${stats}. Prize-linked savings on Solana devnet: save test USDC, withdraw anytime, and one saver wins the prize ` +
    `at each draw. Deposits are never used for prizes. Minimum ${usdc(MIN_DEPOSIT_BASE)} USDC. ${countsFrom(pool)}${owner}${unverified}`
  );
}

export function buildJoinAction(p: {
  origin: string;
  poolId: bigint;
  circle: Circle;
  nowSecs: number;
  demo?: boolean;
}): ActionGetResponse {
  const api = blinkApiUrl(p.origin, p.poolId);
  const minUsdc = Number(MIN_DEPOSIT_BASE) / Number(USDC_UNIT);
  const actions: LinkedAction[] = [
    ...PRESET_AMOUNTS.map((n) => ({ type: "transaction" as const, label: `Save ${n} USDC`, href: `${api}&amount=${n}` })),
    {
      type: "transaction",
      label: "Save",
      href: `${api}&amount={amount}`,
      parameters: [
        {
          type: "number",
          name: "amount",
          label: `Other amount in USDC (min ${minUsdc})`,
          required: true,
          min: minUsdc,
          pattern: "^\\d+(\\.\\d{1,6})?$",
          patternDescription: `A USDC amount of at least ${minUsdc}, like 2.5`,
        },
      ],
    },
  ];

  const { pool, name } = p.circle;
  const title = name ? `Join ${name} on LuckySave` : `Join LuckySave Circle #${p.poolId}`;
  let description = describeCircle(p.circle, p.poolId, p.nowSecs);
  if (p.demo) description += " Demo preview: this site runs on sample data, so saving from the blink is turned off.";

  const action: ActionGetResponse = {
    type: "action",
    icon: `${p.origin}${BLINK_ICON_PATH}`,
    title: p.demo ? `${title} (demo)` : title,
    description,
    label: "Save USDC",
    links: { actions },
  };
  if (pool.status === "drawing") {
    action.disabled = true;
    action.error = { message: "A draw is happening right now. Saving reopens in about a minute." };
  } else if (pool.savers.length >= MAX_SAVERS_PER_POOL) {
    action.error = { message: `This circle is full (${MAX_SAVERS_PER_POOL} savers). Only current savers can add more.` };
  }
  return action;
}

export async function joinGet(req: Request, deps: JoinDeps): Promise<Response> {
  const url = new URL(req.url);
  const poolId = parsePoolId(url.searchParams.get("pool"), deps.defaultPoolId);
  if (poolId === null) return actionError("This circle link is broken: the circle id must be a whole number.");
  const demo = deps.mockMode ?? isMockMode;
  const nowSecs = deps.nowSecs ?? Math.floor(Date.now() / 1000);
  try {
    const circle: Circle | null = demo
      ? { pool: await demoPool(), name: null, creator: null }
      : await loadCircle(deps.connection, poolId);
    if (!circle) return actionError(`LuckySave Circle #${poolId} doesn't exist on Solana devnet.`, 404);
    const action = buildJoinAction({ origin: requestOrigin(req), poolId, circle, nowSecs, demo });
    return actionJson(action, { cache: SHORT_CACHE });
  } catch (err) {
    console.error("[luckysave] blink GET failed:", err);
    return actionError("We couldn't load this circle from Solana devnet. Please try again in a moment.", 502);
  }
}

// ---------- POST ----------

async function readPostBody(req: Request): Promise<Partial<ActionPostRequest> | null> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object" ? (body as Partial<ActionPostRequest>) : null;
  } catch {
    return null;
  }
}

/** `?amount=` (the href template, filled in by the client) or `data.amount` in the body. */
function rawAmount(url: URL, body: Partial<ActionPostRequest> | null): unknown {
  const fromQuery = url.searchParams.get("amount");
  if (fromQuery !== null && fromQuery.trim() !== "" && fromQuery !== "{amount}") return fromQuery;
  const fromBody = (body?.data as Record<string, unknown> | undefined)?.amount;
  return Array.isArray(fromBody) ? fromBody[0] : fromBody;
}

/** Token balance of `ata` in base units, or null when the account does not exist. */
async function tokenBalance(connection: Connection, ata: PublicKey): Promise<bigint | null> {
  try {
    const res = await connection.getTokenAccountBalance(ata, "confirmed");
    return BigInt(res.value.amount);
  } catch (err) {
    if (/could not find account|not a token account|invalid param/i.test(String((err as Error)?.message ?? err))) {
      return null;
    }
    throw err;
  }
}

export async function joinPost(req: Request, deps: JoinDeps): Promise<Response> {
  const url = new URL(req.url);
  const origin = requestOrigin(req);
  const appUrl = `${origin}/app`;

  if (deps.mockMode ?? isMockMode) {
    return actionError(
      `Demo mode: this LuckySave site isn't connected to Solana, so nothing can be saved from a blink. ` +
        `Try the full demo at ${appUrl}.`,
    );
  }

  const poolId = parsePoolId(url.searchParams.get("pool"), deps.defaultPoolId);
  if (poolId === null) return actionError("This circle link is broken: the circle id must be a whole number.");

  const body = await readPostBody(req);
  let account: PublicKey;
  try {
    account = new PublicKey(String(body?.account ?? ""));
  } catch {
    return actionError('Invalid "account": connect a Solana wallet and try again.');
  }
  if (!PublicKey.isOnCurve(account.toBytes())) {
    return actionError("This address can't sign transactions. Use a regular Solana wallet.");
  }

  const raw = rawAmount(url, body);
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return actionError(`Choose how much to save (at least ${usdc(MIN_DEPOSIT_BASE)} USDC).`);
  }
  const amount = parseUsdcAmount(raw);
  if (amount === null) return actionError("Enter the amount in USDC, like 5 or 2.5.");
  if (amount < MIN_DEPOSIT_BASE) return actionError(`The minimum is ${usdc(MIN_DEPOSIT_BASE)} USDC.`);

  try {
    const connection = deps.connection;
    const circle = await loadCircle(connection, poolId);
    if (!circle) return actionError(`LuckySave Circle #${poolId} doesn't exist on Solana devnet.`, 404);
    const { pool } = circle;
    const label = circleLabel(poolId, circle.name);
    if (pool.status !== "open") {
      return actionError("A draw is happening right now. Saving reopens in about a minute, so please try again then.");
    }
    const owner = account.toBase58();
    const alreadySaving = pool.savers.some((s) => s.owner === owner);
    if (!alreadySaving && pool.savers.length >= MAX_SAVERS_PER_POOL) {
      return actionError(`${label} is full (${MAX_SAVERS_PER_POOL} savers), so new savers can't join right now.`);
    }

    const mint = new PublicKey(pool.mint);
    const [held, lamports, latest] = await Promise.all([
      tokenBalance(connection, getAssociatedTokenAddressSync(mint, account)),
      connection.getBalance(account, "confirmed"),
      connection.getLatestBlockhash("confirmed"),
    ]);
    if (held === null || held === BigInt(0)) {
      return actionError(`You don't have test USDC yet. Get free test USDC at ${appUrl} first.`);
    }
    if (held < amount) {
      return actionError(
        `You have ${usdc(held)} test USDC, less than ${usdc(amount)}. Save less, or get free test USDC at ${appUrl}.`,
      );
    }
    if (lamports < MIN_FEE_LAMPORTS) {
      return actionError(
        `You need a little devnet SOL for the network fee. Get some at ${appUrl} (or faucet.solana.com), then try again.`,
      );
    }

    const ix = await buildDepositIx(getProgram(connection), { owner: account, pool, amount });
    const transaction = new Transaction({
      feePayer: account,
      blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight,
    }).add(ix);

    const completed: CompletedAction = {
      type: "completed",
      icon: `${origin}${BLINK_ICON_PATH}`,
      title: `You're saving in ${label}`,
      label: "Saved",
      description:
        `${usdc(amount)} USDC is in the circle and stays yours. ${countsFrom(pool)} ` +
        `See your chance to win or withdraw anytime at ${appUrl}.`,
    };
    const payload = await createPostResponse({
      fields: {
        type: "transaction",
        transaction,
        message: `Save ${usdc(amount)} USDC in ${label}. Only you can withdraw it, anytime.`,
        links: { next: { type: "inline", action: completed } },
      },
    });
    return actionJson(payload);
  } catch (err) {
    console.error("[luckysave] blink POST failed:", err);
    return actionError("We couldn't prepare your deposit on Solana devnet. Please try again in a moment.", 500);
  }
}
