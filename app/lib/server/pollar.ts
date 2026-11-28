/**
 * Server-side Pollar session check (Pollar Server API v3, docs.pollar.xyz
 * "Pollar Server API" > Tokens > POST /v3/tokens/verify, and Users > GET /v3/users).
 *
 * - Auth header is `x-pollar-api-key: <secret key>` (not Authorization).
 * - Responses use the envelope { content, code, success }.
 * - /v3/tokens/verify is stateless (signature + exp) and answers
 *   { userId, applicationId, expiresAt, network, wallet, profile, authProvider }.
 *   `wallet` is the user's primary wallet, which is the Stellar one on a
 *   multichain app, so the Solana address is looked up in GET /v3/users
 *   (`wallets: [{ network, public_key }]`, one per chain) when needed.
 */
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { serverEnv } from "./env";

export class AuthError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export type VerifiedUser = {
  userId: string;
  solanaAddress: string;
  email: string | null;
  /** The primary wallet's custody: "internal" (embedded, e.g. Google), "smart" (passkey) or "external" (a wallet the user brought). */
  walletType: string | null;
  /** How the user signed in, as Pollar reports it (e.g. "google"); null when not reported. */
  authProvider: string | null;
};

/**
 * True for a Pollar user who signed in with their own wallet (Sign in with
 * Solana) instead of an embedded one. Such a wallet can sign any transaction,
 * so the payment-crediting fallback (/api/credit) does not serve it: wallet
 * users save with `deposit` themselves.
 */
export function isExternalWallet(user: Pick<VerifiedUser, "walletType" | "authProvider">): boolean {
  if ((user.walletType ?? "").toLowerCase() === "external") return true;
  return /wallet|siws|external/i.test(user.authProvider ?? "");
}

type Envelope<T> = { success?: boolean; code?: string; content?: T; message?: string };
type VerifyContent = {
  userId: string;
  applicationId: string;
  expiresAt?: number;
  network: "testnet" | "mainnet";
  wallet: { type: string; address: string } | null;
  profile?: { email?: string | null };
  authProvider?: string | null;
};
type UsersContent = { items: { id: string; wallets: { network: string; public_key: string }[] }[] };

export function isSolanaAddress(value: string | undefined | null): value is string {
  if (!value) return false;
  try {
    return bs58.decode(value).length === 32 && new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

async function pollarFetch<T>(path: string, init: RequestInit): Promise<{ status: number; body: Envelope<T> }> {
  const res = await fetch(`${serverEnv.pollarServerUrl}${path}`, {
    ...init,
    headers: { "content-type": "application/json", "x-pollar-api-key": serverEnv.pollarSecretKey, ...init.headers },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as Envelope<T>;
  return { status: res.status, body };
}

const AUTH_MESSAGES: Record<string, string> = {
  SDK_AUTH_TOKEN_EXPIRED: "Your session expired. Please sign in again.",
  SDK_AUTH_INVALID_TOKEN: "Your session is not valid. Please sign in again.",
  SDK_TOKEN_WRONG_APPLICATION: "This session was issued for a different app.",
  API_KEY_NOT_FOUND: "The server's Pollar key is not valid.",
  API_KEY_EXPIRED: "The server's Pollar key has expired.",
  API_KEY_TYPE_NOT_ALLOWED: "The server is configured with a publishable key instead of a secret key.",
};

/** Verifies a Pollar SDK access token and resolves the user's Solana address. */
export async function verifyPollarUser(token: string): Promise<VerifiedUser> {
  if (!serverEnv.pollarSecretKey) {
    throw new AuthError(503, "POLLAR_NOT_CONFIGURED", "Google sign-in is not configured on this server.");
  }
  let verified: { status: number; body: Envelope<VerifyContent> };
  try {
    verified = await pollarFetch<VerifyContent>("/v3/tokens/verify", { method: "POST", body: JSON.stringify({ token }) });
  } catch {
    throw new AuthError(502, "POLLAR_UNREACHABLE", "We couldn't reach the sign-in service. Please try again.");
  }
  const content = verified.body.content;
  if (verified.status !== 200 || !verified.body.success || !content?.userId) {
    const code = verified.body.code ?? "SDK_AUTH_INVALID_TOKEN";
    const status = verified.status >= 400 && verified.status < 500 ? verified.status : 401;
    throw new AuthError(status, code, AUTH_MESSAGES[code] ?? "We couldn't confirm your sign-in. Please sign in again.");
  }

  const email = content.profile?.email ?? null;
  const about = { email, walletType: content.wallet?.type ?? null, authProvider: content.authProvider ?? null };
  if (isSolanaAddress(content.wallet?.address)) {
    return { userId: content.userId, solanaAddress: content.wallet!.address, ...about };
  }

  // Multichain app: the primary wallet is Stellar. Find the user's Solana wallet.
  let users: { status: number; body: Envelope<UsersContent> };
  try {
    users = await pollarFetch<UsersContent>(`/v3/users?q=${encodeURIComponent(content.userId)}&limit=20`, {
      method: "GET",
    });
  } catch {
    throw new AuthError(502, "POLLAR_UNREACHABLE", "We couldn't reach the sign-in service. Please try again.");
  }
  const user = users.body.content?.items?.find((u) => u.id === content.userId);
  const wallets = user?.wallets ?? [];
  const solana =
    wallets.find((w) => /sol/i.test(w.network) && isSolanaAddress(w.public_key)) ??
    wallets.find((w) => isSolanaAddress(w.public_key));
  if (!solana) {
    throw new AuthError(409, "NO_SOLANA_WALLET", "Your account doesn't have a Solana account yet. Enable Solana in Pollar.");
  }
  return { userId: content.userId, solanaAddress: solana.public_key, ...about };
}
