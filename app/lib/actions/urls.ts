/**
 * Links for sharing a LuckySave circle as a blink (Solana Action).
 *
 * Browser-safe: no Node, RPC or @solana/actions imports, so ShareBlink can use
 * it. The Action API itself lives in ./join.ts and app/api/actions/join.
 */

export type PoolIdLike = bigint | number | string;

/**
 * Dialect's interstitial blink client: renders any Action URL as a blink in the browser. A third-party
 * site that was paused in Nov 2026 (docs/BLINKS.md), so the app offers it only as a secondary link.
 */
export const DIAL_TO_URL = "https://dial.to/";
/** The URL scheme of an Action link, per the Solana Actions spec. */
export const SOLANA_ACTION_PROTOCOL = "solana-action:";
export const BLINK_CLUSTER = "devnet";

function cleanOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "");
}

/** The Action API URL of a circle, e.g. `https://site/api/actions/join?pool=7`. */
export function blinkApiUrl(origin: string, poolId: PoolIdLike): string {
  return `${cleanOrigin(origin)}/api/actions/join?pool=${encodeURIComponent(String(poolId))}`;
}

/**
 * The human link for a circle, e.g. `https://site/c/7`. actions.json maps it
 * to blinkApiUrl, so blink clients unfurl it as the join action; everyone else
 * opens the page at /c/<id>.
 */
export function circleUrl(origin: string, poolId: PoolIdLike): string {
  return `${cleanOrigin(origin)}/c/${encodeURIComponent(String(poolId))}`;
}

/** `solana-action:<api url>`: an explicit Action link. */
export function solanaActionUrl(apiUrl: string): string {
  return `${SOLANA_ACTION_PROTOCOL}${apiUrl}`;
}

/** `https://dial.to/?action=solana-action:<url-encoded api url>&cluster=devnet`. */
export function dialToUrl(apiUrl: string, cluster: string = BLINK_CLUSTER): string {
  return `${DIAL_TO_URL}?action=${SOLANA_ACTION_PROTOCOL}${encodeURIComponent(apiUrl)}&cluster=${encodeURIComponent(cluster)}`;
}

/** Default text for a shared circle link: the circle's (cleaned) name when it has one, else its number. */
export function shareMessage(poolId: PoolIdLike, name?: string | null): string {
  const circle = name?.trim() || `Circle #${String(poolId)}`;
  return `I'm saving with LuckySave: save in dollars and win prize draws anyone can verify. Join ${circle} on LuckySave:`;
}

/** X (Twitter) compose window with the text and link filled in. */
export function shareOnXUrl(url: string, text: string): string {
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

/** WhatsApp share (app on phones, web elsewhere). WhatsApp has no blink support, so the link opens the site. */
export function shareOnWhatsAppUrl(url: string, text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;
}
