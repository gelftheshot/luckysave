/**
 * Links for sharing a LuckySave circle: its page, its Solana Action (the
 * "blink"), how /actions.json maps one to the other, and share links for X
 * and WhatsApp.
 *
 * Browser-safe: no Node, RPC or @solana/actions imports, so the share
 * components can use it. The Action API itself lives in ./join.ts and
 * app/api/actions/join. Sharing needs no third-party viewer: the circle page
 * draws the Action's card itself, from our own API (components/BlinkPreview).
 */

export type PoolIdLike = bigint | number | string;

/** The public site. Links that must work away from this computer (a QR code a phone scans) use it. */
export const LIVE_ORIGIN = "https://luckysave-lovat.vercel.app";
/** The URL scheme of an Action link, per the Solana Actions spec. */
export const SOLANA_ACTION_PROTOCOL = "solana-action:";

function cleanOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "");
}

/**
 * The site's public origin: `https://<host>` for a production host name such
 * as Vercel's VERCEL_PROJECT_PRODUCTION_URL (a bare host, no scheme), else
 * LIVE_ORIGIN.
 */
export function publicOrigin(host?: string | null): string {
  const value = (host ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/i.test(value) ? `https://${value.toLowerCase()}` : LIVE_ORIGIN;
}

/** The Action API URL of a circle, e.g. `https://site/api/actions/join?pool=7`. */
export function blinkApiUrl(origin: string, poolId: PoolIdLike): string {
  return `${cleanOrigin(origin)}/api/actions/join?pool=${encodeURIComponent(String(poolId))}`;
}

/**
 * The human link for a circle, e.g. `https://site/c/7`. actions.json maps it
 * to blinkApiUrl, so apps that support Solana Actions can show it as the join
 * card; everyone else opens the page at /c/<id>.
 */
export function circleUrl(origin: string, poolId: PoolIdLike): string {
  return `${cleanOrigin(origin)}/c/${encodeURIComponent(String(poolId))}`;
}

/** `solana-action:<api url>`: an explicit Action link. */
export function solanaActionUrl(apiUrl: string): string {
  return `${SOLANA_ACTION_PROTOCOL}${apiUrl}`;
}

// ---------- actions.json ----------

/** One rule of /actions.json (Solana Actions spec): site paths that match `pathPattern` are the Action at `apiPath`. */
export type ActionsRule = { pathPattern: string; apiPath: string };

export type ActionsMatch = { rule: ActionsRule; apiUrl: string };

/**
 * The Action that a link to this site stands for, read the way blink clients
 * read actions.json (Dialect's blinks-core URL mapper): the first rule whose
 * pathPattern matches the link's path, where `*` is one path segment and `**`
 * the rest of the path, each put into apiPath in order. A relative apiPath
 * keeps the link's origin and query string. Null when no rule matches.
 */
export function matchActionsRule(siteUrl: string, rules: readonly ActionsRule[]): ActionsMatch | null {
  let url: URL;
  try {
    url = new URL(siteUrl);
  } catch {
    return null;
  }
  for (const rule of rules) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(`^${rule.pathPattern.replace(/\*\*/g, "(.*)").replace(/\/(\*)/g, "/([^/]+)")}$`);
    } catch {
      continue;
    }
    const match = url.pathname.match(pattern);
    if (!match) continue;
    let mapped = rule.apiPath;
    for (const group of match.slice(1)) mapped = mapped.replace(/\*+/, group);
    const apiUrl = /^https?:\/\//i.test(mapped) ? mapped : `${url.origin}${mapped}${url.search}`;
    return { rule, apiUrl };
  }
  return null;
}

// ---------- share text and links ----------

/** Default text for a shared circle link: the circle's (cleaned) name when it has one, else its number. */
export function shareMessage(poolId: PoolIdLike, name?: string | null): string {
  const circle = name?.trim() || `Circle #${String(poolId)}`;
  return `I'm saving with LuckySave: save in dollars and win prize draws anyone can verify. Join ${circle} on LuckySave:`;
}

/**
 * X (Twitter) compose window with the text and link filled in. X shows its own
 * link card for the page (its title and picture), not a Blink with buttons.
 */
export function shareOnXUrl(url: string, text: string): string {
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

/** WhatsApp share (the app on phones, the web elsewhere). The link opens the page and its picture. */
export function shareOnWhatsAppUrl(url: string, text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
}
