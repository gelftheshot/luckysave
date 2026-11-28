"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { isMockMode } from "@/lib/config";
import { PHANTOM_DEVNET_HINT } from "@/lib/errors";
import { useSession } from "@/lib/session";
import { Button } from "./ui";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.78.43 3.45 1.18 4.94l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.6 10.6 0 0 0 12 1 11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
    </svg>
  );
}

function PhantomIcon() {
  return (
    <span aria-hidden className="grid size-5 place-items-center rounded-md bg-phantom text-[11px] font-bold text-white">
      P
    </span>
  );
}

/** "Continue with Google" (Pollar) and "Connect Phantom". Redirects to /app after signing in here. */
export function SignInButtons({ stay = false }: { stay?: boolean }) {
  const { session, signInWithGoogle, connectPhantom, connecting, googleAvailable, phantomInstalled, phantomViaApp } = useSession();
  const router = useRouter();
  const clicked = useRef(false);

  useEffect(() => {
    if (!stay && clicked.current && session) router.push("/app");
  }, [session, stay, router]);

  if (session && !stay) {
    return (
      <Link href="/app" className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-brand px-6 font-semibold text-white hover:bg-brand-deep">
        Go to my savings →
      </Link>
    );
  }

  return (
    <div className="flex w-full flex-col gap-3 sm:max-w-md">
      <Button
        variant="secondary"
        block
        onClick={() => {
          clicked.current = true;
          signInWithGoogle();
        }}
        disabled={!googleAvailable}
      >
        <GoogleIcon /> Continue with Google
      </Button>
      <Button
        variant="secondary"
        block
        busy={connecting}
        onClick={() => {
          clicked.current = true;
          connectPhantom();
        }}
      >
        <PhantomIcon /> {phantomInstalled || isMockMode ? "Connect Phantom" : phantomViaApp ? "Open in Phantom" : "Get Phantom"}
      </Button>
      <p className="text-center text-xs text-muted">
        {googleAvailable
          ? "Google sign-in needs no crypto wallet and no fees."
          : "Google sign-in isn't configured on this deployment yet."}
        {isMockMode && " Demo mode: both buttons open a demo account."}
      </p>
      {!isMockMode && (
        <p className="text-center text-xs text-muted">
          Phantom must be on the test network: {PHANTOM_DEVNET_HINT}.
        </p>
      )}
    </div>
  );
}
