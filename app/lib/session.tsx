"use client";

/**
 * One "who is saving" session for the whole app, whichever way the user
 * signed in: Pollar (Google), Phantom, or the demo account in demo mode.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { PhantomWalletName } from "@solana/wallet-adapter-phantom";
import { usePollarApi, type PollarApi } from "@/components/PollarLayer";
import { isMockMode } from "./config";
import { DEMO_USER } from "./mock";
import { shortAddress } from "./format";

export type SessionKind = "pollar" | "phantom" | "demo";

export type Session = {
  kind: SessionKind;
  /** Solana address the savings belong to; null while a Pollar wallet is being created. */
  address: string | null;
  label: string;
};

type SessionContextValue = {
  session: Session | null;
  connecting: boolean;
  phantomInstalled: boolean;
  /** A phone browser without Phantom: the button opens this page inside the Phantom app instead. */
  phantomViaApp: boolean;
  googleAvailable: boolean;
  signInWithGoogle: () => void;
  connectPhantom: () => void;
  signOut: () => void;
  pollar: PollarApi;
};

const SessionContext = createContext<SessionContextValue | null>(null);

// ---- demo session (persisted per browser) ----
const DEMO_KEY = "luckysave:demo-session";
let demoSession: Session | null | undefined;
const demoListeners = new Set<() => void>();

function readDemoSession(): Session | null {
  if (demoSession === undefined) {
    try {
      const raw = window.localStorage.getItem(DEMO_KEY);
      demoSession = raw ? (JSON.parse(raw) as Session) : null;
    } catch {
      demoSession = null;
    }
  }
  return demoSession;
}

function writeDemoSession(value: Session | null) {
  demoSession = value;
  try {
    if (value) window.localStorage.setItem(DEMO_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(DEMO_KEY);
  } catch {
    // storage unavailable: keep it in memory only
  }
  demoListeners.forEach((l) => l());
}

function subscribeDemoSession(cb: () => void) {
  demoListeners.add(cb);
  return () => demoListeners.delete(cb);
}

const subscribeNothing = () => () => {};
const isPhoneBrowser = () => /Android|iPhone|iPad|iPod/i.test(window.navigator.userAgent);

/** Phantom's universal link that opens `url` in the Phantom app's own browser (where the wallet is available). */
export function phantomBrowseLink(url: string, origin: string): string {
  return `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(origin)}`;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const pollar = usePollarApi();
  const { wallets, wallet, select, connect, disconnect, publicKey, connected, connecting } = useWallet();
  const demo = useSyncExternalStore(subscribeDemoSession, readDemoSession, () => null);
  const wantsPhantom = useRef(false);

  const phantom = wallets.find((w) => w.adapter.name === PhantomWalletName);
  // The server cannot see the extension, so the hydration render must not either: React then keeps the server HTML
  // and re-renders with the real answer right after, instead of reporting a mismatch ("Get Phantom" vs "Use Phantom").
  const hydrated = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const phantomInstalled =
    hydrated && (phantom?.readyState === WalletReadyState.Installed || phantom?.readyState === WalletReadyState.Loadable);
  const phone = useSyncExternalStore(subscribeNothing, isPhoneBrowser, () => false);
  const phantomViaApp = !phantomInstalled && phone;

  // select() only takes effect on the next render; connect once Phantom is the selected wallet.
  useEffect(() => {
    if (wantsPhantom.current && wallet?.adapter.name === PhantomWalletName && !connected && !connecting) {
      wantsPhantom.current = false;
      connect().catch(() => {
        // user closed the Phantom popup; nothing to do
      });
    }
  }, [wallet, connected, connecting, connect]);

  const signInWithGoogle = useCallback(() => {
    if (isMockMode && !pollar.available) {
      writeDemoSession({ kind: "demo", address: DEMO_USER, label: "Demo account (Google)" });
      return;
    }
    pollar.login();
  }, [pollar]);

  const connectPhantom = useCallback(() => {
    if (isMockMode) {
      writeDemoSession({ kind: "demo", address: DEMO_USER, label: "Demo account (Phantom)" });
      return;
    }
    if (!phantomInstalled) {
      // On a phone the extension is never there: open this page in the Phantom app's browser instead.
      if (phone) window.location.href = phantomBrowseLink(window.location.href, window.location.origin);
      else window.open("https://phantom.com/download", "_blank", "noopener,noreferrer");
      return;
    }
    wantsPhantom.current = true;
    if (wallet?.adapter.name === PhantomWalletName) {
      wantsPhantom.current = false;
      connect().catch(() => {});
    } else {
      select(PhantomWalletName);
    }
  }, [phantomInstalled, phone, wallet, select, connect]);

  const signOut = useCallback(() => {
    if (pollar.isAuthenticated) pollar.logout();
    if (connected) void disconnect();
    writeDemoSession(null);
  }, [pollar, connected, disconnect]);

  const session = useMemo<Session | null>(() => {
    if (pollar.isAuthenticated) {
      return { kind: "pollar", address: pollar.solanaAddress, label: pollar.email ?? "Google account" };
    }
    if (connected && publicKey) {
      const address = publicKey.toBase58();
      return { kind: "phantom", address, label: `Phantom ${shortAddress(address)}` };
    }
    return demo;
  }, [pollar.isAuthenticated, pollar.solanaAddress, pollar.email, connected, publicKey, demo]);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      connecting,
      phantomInstalled,
      phantomViaApp,
      googleAvailable: pollar.available || isMockMode,
      signInWithGoogle,
      connectPhantom,
      signOut,
      pollar,
    }),
    [session, connecting, phantomInstalled, phantomViaApp, pollar, signInWithGoogle, connectPhantom, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}
