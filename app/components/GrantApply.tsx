"use client";

import { useState } from "react";
import { useSaverActions, type ActionResult } from "@/lib/actions";
import { currentCopy, PHANTOM_DEVNET_HINT } from "@/lib/errors";
import { entryProblem, FOREIGN_RELAYER_MESSAGE, type FairDrawView } from "@/lib/fair";
import { fundingLine, fundingView, OUTSIDE_SPONSOR_NOTE } from "@/lib/fairView";
import { baseToDecimal, formatUsd, parseUsd, shortAddress } from "@/lib/format";
import { useAppConfig, useNowSecs } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useFairActions, type FairActionResult } from "./FairData";
import { SignInButtons } from "./SignInButtons";
import { Button, Card, Notice, TxLink } from "./ui";

const ZERO = BigInt(0);

function Result({ result }: { result: FairActionResult | ActionResult | null }) {
  if (!result) return null;
  return (
    <Notice tone={result.ok ? "success" : "error"}>
      {currentCopy(result.message)} {result.ok && <TxLink signature={result.signature} />}
    </Notice>
  );
}

/**
 * Apply while applications are open. Every application needs the draw's
 * relayer to co-sign it, so this site serves only draws whose relayer is its
 * own server key: Google sign-in (the server enters the signed-in user's own
 * address, POST /api/fair/enter), or Phantom signing an entry the server
 * built and co-signed (POST /api/actions/apply).
 */
export function GrantApply({ draw }: { draw: FairDrawView }) {
  const { session, signOut } = useSession();
  const { data: appConfig } = useAppConfig();
  const { applyWithGoogle, applyWithWallet } = useFairActions();
  const now = useNowSecs();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FairActionResult | null>(null);

  // This site can co-sign when the draw's relayer is its server key (assumed while the settings load).
  const served = appConfig === undefined || (appConfig.relayer !== null && appConfig.relayer === draw.relayer);
  const me = session?.address ?? null;
  const position = me ? draw.entrants.findIndex((e) => e.wallet === me) : -1;
  const problem = me && now ? entryProblem(draw, me, now) : null;

  async function apply(kind: "google" | "wallet") {
    setBusy(true);
    setResult(null);
    const res = kind === "google" ? await applyWithGoogle(draw) : await applyWithWallet(draw);
    setResult(res);
    setBusy(false);
  }

  let body;
  if (position >= 0) {
    body = (
      <div className="rounded-2xl border border-brand/20 bg-brand-soft px-4 py-4 text-brand-deep">
        <p className="font-semibold">
          ✓ You&apos;re on the list: applicant #{position + 1} of {draw.entrants.length}
        </p>
        <p className="mt-1 text-sm">
          At the deadline the list is locked, then the recipients are picked from two later block hashes. Keep this page open to
          watch, or come back later.
        </p>
      </div>
    );
  } else if (problem && problem.code !== "AlreadyEntered") {
    body = <Notice tone="info">{problem.message}</Notice>;
  } else if (!served) {
    body = (
      <Notice tone="info">
        {appConfig?.relayer === null
          ? "This site can't co-sign applications right now, so nobody can apply through it. Please try again later."
          : FOREIGN_RELAYER_MESSAGE}
      </Notice>
    );
  } else if (!session) {
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">
          Sign in to apply. With Google, the site enters your own account for you: no wallet app needed. With Phantom, your
          wallet signs for itself.
        </p>
        <SignInButtons stay />
      </div>
    );
  } else {
    const viaGoogle = session.kind === "pollar" || (session.kind === "demo" && session.label.includes("Google"));
    const waiting = session.kind === "pollar" && !session.address;
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">
          Applying as <span className="font-semibold text-ink">{session.kind === "pollar" ? session.label : shortAddress(session.address ?? "", 5)}</span>
          {session.kind === "pollar" && session.address && <> (wallet {shortAddress(session.address, 4)})</>}.{" "}
          {viaGoogle
            ? "The server enters your own address and pays the network fee; the list shows it as “via server”."
            : session.kind === "phantom"
              ? `Your wallet signs for itself and pays a tiny devnet network fee; LuckySave's server co-signs after its rate limit, as it does for every application. Phantom must be on the test network: ${PHANTOM_DEVNET_HINT}.`
              : "Sample mode: nothing touches the blockchain."}
        </p>
        <Button block busy={busy} disabled={waiting} onClick={() => void apply(viaGoogle ? "google" : "wallet")}>
          {waiting ? "Setting up your account…" : viaGoogle ? "Apply with my Google account" : "Apply with Phantom"}
        </Button>
        {result?.code === "EXTERNAL_WALLET" && (
          <Button variant="secondary" className="self-start" onClick={signOut}>
            Sign out
          </Button>
        )}
      </div>
    );
  }

  return (
    <section id="apply" className="scroll-mt-24">
      <Card>
        <h2 className="text-xl font-semibold">Apply</h2>
        <p className="mt-1 text-sm text-muted">
          One application per account. Your account address goes on the public list below; nothing else about you does.
        </p>
        <div className="mt-4 flex flex-col gap-3">
          {body}
          <Result result={result} />
        </div>
      </Card>
    </section>
  );
}

/**
 * "Fund the grants", shown before the deadline: anyone can add test dollars
 * to the grant vault with Phantom. At the deadline anyone can lock the list,
 * and the lock offers only the grants the vault can pay ("2 of 3 grants
 * funded"). A sponsor who is not the organizer is told where leftovers go.
 */
export function GrantFund({ draw, vault }: { draw: FairDrawView; vault: bigint | undefined }) {
  const { session, connectPhantom, connecting } = useSession();
  const { fundGrants } = useFairActions();
  const { getTestDollars } = useSaverActions();
  const f = fundingView(draw, vault);
  const organizer = session?.address === draw.organizer;
  const [input, setInput] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FairActionResult | ActionResult | null>(null);

  const value = input ?? (f.missing > ZERO ? baseToDecimal(f.missing) : "");
  const amount = value.trim() === "" ? null : parseUsd(value);
  const canSign = session?.kind === "phantom" || session?.kind === "demo";

  async function fund() {
    if (amount === null) return;
    setBusy(true);
    setResult(null);
    const res = await fundGrants(draw, amount);
    setResult(res);
    if (res.ok) setInput(null);
    setBusy(false);
  }

  return (
    <section id="fund" className="scroll-mt-24">
      <Card>
        <h2 className="text-xl font-semibold">Fund the grants</h2>
        <p className="mt-1 text-sm text-muted">
          The money waits in the draw&apos;s own vault until the program pays the recipients. On devnet, grants are
          sponsor-funded test dollars. Anyone can add to it: fund before the deadline, because anyone can lock the list at the
          deadline.
        </p>
        <div className="mt-4">
          <p className="num text-2xl font-semibold">
            {vault === undefined ? "…" : formatUsd(vault)} <span className="text-base font-normal text-muted">of {formatUsd(f.full)} in the vault</span>
          </p>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-line"
            role="progressbar"
            aria-label="Grant vault funding"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(f.share * 100)}
          >
            <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${f.share * 100}%` }} />
          </div>
          <p className="mt-2 text-sm text-muted" aria-live="polite">
            {fundingLine(f)}
          </p>
        </div>

        {f.missing > ZERO && (
          <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
            {!organizer && <p className="rounded-2xl bg-paper px-4 py-3 text-sm text-muted">{OUTSIDE_SPONSOR_NOTE}</p>}
            {canSign ? (
              <>
                <label htmlFor="fund-amount" className="text-sm font-semibold">
                  Amount to add
                </label>
                <div className="flex flex-col gap-2 min-[480px]:flex-row">
                  <div className="flex flex-1 items-center rounded-2xl border border-line bg-white px-4 focus-within:border-brand">
                    <span className="text-lg font-semibold text-muted">$</span>
                    <input
                      id="fund-amount"
                      inputMode="decimal"
                      autoComplete="off"
                      value={value}
                      onChange={(e) => {
                        setInput(e.target.value);
                        setResult(null);
                      }}
                      aria-invalid={value.trim() !== "" && amount === null}
                      className="num w-full bg-transparent px-2 py-3 text-lg font-semibold outline-none"
                    />
                  </div>
                  <Button busy={busy} disabled={amount === null} onClick={() => void fund()}>
                    {session?.kind === "demo" ? "Add (sample)" : "Fund with Phantom"}
                  </Button>
                </div>
                {value.trim() !== "" && amount === null && (
                  <p className="text-sm font-medium text-danger">Enter an amount like 50 or 2.50.</p>
                )}
                <Button
                  variant="ghost"
                  className="min-h-11 self-start px-3 text-sm"
                  onClick={async () => {
                    setResult(null);
                    setResult(await getTestDollars());
                  }}
                >
                  Get test dollars
                </Button>
              </>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-muted">
                  {session?.kind === "pollar"
                    ? "Google sign-in can apply, but funding needs a wallet that signs, like Phantom."
                    : "Funding needs a wallet that signs, like Phantom."}
                </p>
                {session?.kind !== "pollar" && (
                  <Button variant="secondary" className="self-start" busy={connecting} onClick={connectPhantom}>
                    Connect Phantom
                  </Button>
                )}
              </div>
            )}
            <Result result={result} />
          </div>
        )}
      </Card>
    </section>
  );
}
