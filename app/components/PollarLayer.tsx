"use client";

/**
 * Pollar integration (Google login + gasless USDC), @pollar/react 0.12.0.
 * Docs: docs.pollar.xyz — "@pollar/react" (PollarProvider, usePollar, Wallets per chain),
 * "Payments UI" > "On Solana" (sendPayment with chain 'SOLANA', base units, mint),
 * "@pollar/core" (getAuthState, refresh, getUserProfile), "Error Codes".
 *
 * The rest of the app talks to Pollar only through the small PollarApi below,
 * so it renders the same with or without a publishable key.
 */
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { PollarProvider, usePollar } from "@pollar/react";
import type { PollarClient, SubmitOutcome } from "@pollar/core";
import { PublicKey } from "@solana/web3.js";
import { config, pollarEnabled } from "@/lib/config";

export type PollarApi = {
  available: boolean;
  isAuthenticated: boolean;
  /** false while a restored session is still being revalidated: gate signing on it. */
  verified: boolean;
  /** The user's Pollar-managed Solana address (null until the wallet exists). */
  solanaAddress: string | null;
  email: string | null;
  login: () => void;
  logout: () => void;
  /** The SDK access token, refreshed when it is about to expire. Sent to our API routes. */
  getAccessToken: () => Promise<string | null>;
  /** Gasless SPL transfer: amount in base units (USDC has 6 decimals). */
  sendUsdc: (destination: string, amount: bigint, mint: string) => Promise<SubmitOutcome>;
};

const disabled: PollarApi = {
  available: false,
  isAuthenticated: false,
  verified: false,
  solanaAddress: null,
  email: null,
  login: () => {},
  logout: () => {},
  getAccessToken: async () => null,
  sendUsdc: async () => ({ status: "error", code: "POLLAR_NOT_CONFIGURED", message: "Google sign-in is not configured." }),
};

const PollarContext = createContext<PollarApi>(disabled);

function isSolanaKey(address: string): boolean {
  try {
    return new PublicKey(address).toBase58() === address;
  } catch {
    return false;
  }
}

export function usePollarApi(): PollarApi {
  return useContext(PollarContext);
}

/**
 * Reads the session's access token from the client's auth state
 * (`getAuthState()` -> `{ step: 'authenticated', session.token }`) and refreshes
 * it first when it expires within a minute. The server checks it with
 * POST /v3/tokens/verify (stateless: signature + exp).
 */
async function readAccessToken(client: PollarClient): Promise<string | null> {
  const current = () => {
    const state = client.getAuthState();
    return state.step === "authenticated" ? state.session.token : null;
  };
  let token = current();
  if (!token) return null;
  const expiresMs = token.expiresAt > 1e12 ? token.expiresAt : token.expiresAt * 1000;
  if (expiresMs - Date.now() < 60_000) {
    try {
      await client.refresh();
    } catch {
      // fall through with the current token; the server will answer 401 if it is stale
    }
    token = current();
  }
  return token?.accessToken ?? null;
}

function PollarBridge({ children }: { children: ReactNode }) {
  const { isAuthenticated, verified, wallets, login, logout, sendPayment, getClient } = usePollar();
  // `chain` is optional on WalletInfo: fall back to an untagged address that parses as a Solana key.
  const solanaAddress =
    wallets.find((w) => w.chain === "SOLANA")?.address ??
    wallets.find((w) => !w.chain && isSolanaKey(w.address))?.address ??
    null;
  const email = useMemo(
    () => (isAuthenticated ? (getClient().getUserProfile()?.mail ?? null) : null),
    [isAuthenticated, getClient],
  );

  const api = useMemo<PollarApi>(
    () => ({
      available: true,
      isAuthenticated,
      verified,
      solanaAddress,
      email,
      login: () => login({ provider: "google" }),
      logout: () => {
        void logout();
      },
      getAccessToken: () => readAccessToken(getClient()),
      sendUsdc: (destination, amount, mint) =>
        sendPayment({ chain: "SOLANA", destination, amount: amount.toString(), mint }),
    }),
    [isAuthenticated, verified, solanaAddress, email, login, logout, sendPayment, getClient],
  );

  return <PollarContext.Provider value={api}>{children}</PollarContext.Provider>;
}

/** Before hydration Pollar is "available" (buttons enabled) but does nothing yet. */
const notMounted: PollarApi = { ...disabled, available: true };

const noopSubscribe = () => () => {};

/** true only in the browser after hydration (PollarClient must not be built server-side). */
function useIsClient(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

export function PollarLayer({ children }: { children: ReactNode }) {
  const isClient = useIsClient();
  if (!pollarEnabled) return <>{children}</>;
  if (!isClient) return <PollarContext.Provider value={notMounted}>{children}</PollarContext.Provider>;
  return (
    <PollarProvider client={{ apiKey: config.pollarKey }}>
      <PollarBridge>{children}</PollarBridge>
    </PollarProvider>
  );
}
