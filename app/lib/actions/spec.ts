/**
 * Solana Actions plumbing shared by app/api/actions/** and /actions.json:
 * spec headers (CORS, X-Action-Version, X-Blockchain-Ids), JSON responses and
 * the actions.json rules. Server only (it pulls in @solana/actions).
 */
import { BLOCKCHAIN_IDS, createActionHeaders, type ActionError, type ActionsJson } from "@solana/actions";

/**
 * Spec version we declare. Everything the join blink uses (typed inputs with
 * `min`, action chaining with an inline "completed" action) exists since 2.2,
 * so any client from 2.2 up renders it. Clients refuse versions newer than
 * they support, so declaring the oldest version we need keeps older clients.
 * Newer fields we send (LinkedAction.type, required since 2.3) are ignored by
 * older clients, which default to "transaction" anyway.
 */
export const ACTION_VERSION = "2.2";

/** Devnet genesis hash (RPC `getGenesisHash`, checked 28 Nov 2026). */
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
/** CAIP-2 chain id: "solana:" + the first 32 characters of the genesis hash. */
export const DEVNET_BLOCKCHAIN_ID: string = BLOCKCHAIN_IDS.devnet;

/**
 * Access-Control-Allow-Origin: *, the spec's allowed methods and headers,
 * Access-Control-Expose-Headers, Content-Type, X-Action-Version and
 * X-Blockchain-Ids. Only the Actions routes and actions.json may use these.
 */
export const ACTION_HEADERS: Readonly<Record<string, string>> = Object.freeze(
  createActionHeaders({ chainId: DEVNET_BLOCKCHAIN_ID, actionVersion: ACTION_VERSION }),
);

export const NO_STORE = "no-store";
/** Live stats may be up to ~10 s old; a viral link then costs the RPC one read per 10 s. */
export const SHORT_CACHE = "public, max-age=0, s-maxage=10, stale-while-revalidate=30";

export function actionJson(body: unknown, opts: { status?: number; cache?: string } = {}): Response {
  return Response.json(body, {
    status: opts.status ?? 200,
    headers: { ...ACTION_HEADERS, "Cache-Control": opts.cache ?? NO_STORE },
  });
}

/** An error the blink client shows to the user (spec: ActionError with a 4xx/5xx status). */
export function actionError(message: string, status = 400): Response {
  const body: ActionError = { message };
  return actionJson(body, { status });
}

/** CORS preflight answer for every Actions route. */
export function actionOptions(): Response {
  return new Response(null, { status: 200, headers: { ...ACTION_HEADERS, "Cache-Control": NO_STORE } });
}

/**
 * Origin for the absolute URLs in a response (icon, hrefs). Uses the request
 * URL's host; only the scheme follows X-Forwarded-Proto, so an https tunnel
 * in front of `next dev` still yields https links.
 */
export function requestOrigin(req: Request): string {
  const url = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (proto === "https" && url.protocol === "http:") url.protocol = "https:";
  return url.origin;
}

/**
 * Served at /actions.json. Relative apiPaths keep the `?pool=` query: Dialect's
 * client fills `*` into a relative apiPath and appends the original query,
 * but drops the query of an absolute apiPath.
 */
export const ACTIONS_JSON: ActionsJson = {
  rules: [
    // https://site/c/7 -> https://site/api/actions/join?pool=7
    { pathPattern: "/c/*", apiPath: "/api/actions/join?pool=*" },
    // Idempotent rule: the Action API URLs are themselves blink URLs.
    { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
  ],
};
