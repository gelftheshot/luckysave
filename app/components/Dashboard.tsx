"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useSWRConfig } from "swr";
import { pendingPoolId, usePendingCredits, useSaverActions, type ActionResult } from "@/lib/actions";
import { useCircle } from "@/lib/circle-context";
import { chanceOf, chanceView, prizeLabel } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { MAX_SAVERS } from "@/lib/constants";
import { currentCopy, PHANTOM_DEVNET_HINT } from "@/lib/errors";
import { formatChance, formatUsd, formatUsdShort } from "@/lib/format";
import {
  depositBoxState,
  eligibility,
  eligibilityText,
  FIRST_SAVE,
  ODDS_ESTIMATE_NOTE,
  onboardingStep,
  type OnboardingStep,
} from "@/lib/guidance";
import { useAppConfig, useDepositBox, usePool, useWalletDollars } from "@/lib/hooks";
import type { PoolView } from "@/lib/program";
import { useSession, type Session } from "@/lib/session";
import { Countdown } from "./Countdown";
import { OnChainDetails } from "./Details";
import { MyHistory } from "./History";
import { LiveDrawBanner } from "./LiveDrawBanner";
import { MoneyPanel } from "./MoneyPanel";
import { PoolUnavailable, StaleDataNotice } from "./PoolStats";
import { SignInButtons } from "./SignInButtons";
import { Button, Card, cx, Label, Notice, Skeleton, Spinner, TxLink } from "./ui";

const ZERO = BigInt(0);

/** Where "Save $2" in the first-save guide points. */
const SAVE_FORM_ID = "save-form";

export function SignedOut({ compact = false }: { compact?: boolean }) {
  const Heading = compact ? "h2" : "h1";
  const card = (
    <Card className="p-6 sm:p-8">
      <Heading className="text-2xl font-semibold tracking-tight">Sign in to start saving</Heading>
      <p className="mt-2 text-muted">
        Continue with Google and a wallet is created for you: no wallet app and no seed phrase. Or use Phantom.
      </p>
      <div className="mt-6">
        <SignInButtons stay />
      </div>
    </Card>
  );
  return compact ? card : <div className="mx-auto max-w-md px-4 py-10">{card}</div>;
}

export function AccountBar({ session }: { session: Session }) {
  const { signOut } = useSession();
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-muted">Signed in as</p>
        <p className="truncate font-semibold">{session.label}</p>
      </div>
      <Button variant="secondary" className="min-h-10 shrink-0 whitespace-nowrap px-4 text-sm" onClick={signOut}>
        Sign out
      </Button>
    </div>
  );
}

/** "Your chance": the saver's draw weight (money held since the last draw) over everyone's. */
function BalanceCard({ pool, address }: { pool: PoolView; address: string }) {
  const me = pool.savers.find((s) => s.owner === address);
  const c = chanceOf(pool, address);
  const next = c.drawNumber;
  const view = chanceView(pool, address);
  const when = eligibility(pool, address);
  // Fresh money and the all-fresh postponement are explained right under the amount, so a 0 never looks like a failed deposit.
  const nextToAmount = when.kind === "fresh-only" || when.kind === "postpone" || when.kind === "mixed";
  const estimate = pool.status === "open" && c.balance > ZERO;

  return (
    <Card className="bg-brand-deep text-white">
      <p className="text-sm font-medium text-white/70">Your savings</p>
      <p className="num mt-1 break-words text-4xl font-semibold min-[400px]:text-5xl sm:text-6xl">{formatUsd(c.balance)}</p>
      {nextToAmount && <p className="mt-3 rounded-2xl bg-white/10 px-3 py-2 text-sm">{eligibilityText(when, pool.round)}</p>}
      <div className="mt-6 grid grid-cols-2 gap-4 border-t border-white/15 pt-5">
        <div className="min-w-0">
          {view.kind === "waiting" ? (
            <>
              <p className="text-sm text-white/70">Your chance</p>
              <p className="mt-1 text-xl font-semibold leading-tight text-gold-bright sm:text-2xl">Counts from draw #{view.countsFrom}</p>
              <p className="mt-1 text-xs text-white/70">
                About <span className="num font-semibold">{formatChance(view.estimate.share, view.estimate.total)}</span> then, if
                nothing changes.
              </p>
            </>
          ) : view.kind === "none" ? (
            <>
              <p className="text-sm text-white/70">Your chance in draw #{next}</p>
              <p className="num mt-1 text-3xl font-semibold text-white/60 sm:text-4xl">—</p>
            </>
          ) : (
            <>
              <p className="text-sm text-white/70">Your chance in draw #{next}</p>
              <p className="num mt-1 text-3xl font-semibold text-gold-bright sm:text-4xl">
                {view.kind === "alone" ? "100%" : formatChance(view.share, view.total)}
              </p>
              {view.kind === "alone" && <p className="mt-1 text-xs text-white/70">You&apos;re the only saver so far.</p>}
            </>
          )}
        </div>
        <div className="min-w-0">
          <p className="text-sm text-white/70">Won so far</p>
          <p className="num mt-1 truncate text-3xl font-semibold sm:text-4xl">{formatUsdShort(me?.totalWon ?? ZERO)}</p>
        </div>
      </div>
      <p className="mt-4 text-sm text-white/70">
        {nextToAmount ? "" : `${eligibilityText(when, pool.round)} `}
        {estimate && ODDS_ESTIMATE_NOTE}
      </p>
    </Card>
  );
}

function PrizeCard({ pool }: { pool: PoolView }) {
  const { paths, featured } = useCircle();
  const emptyPot = pool.prizePot === ZERO;
  return (
    <Card className="bg-gold-soft">
      <Label>{prizeLabel(pool.drawIntervalSecs)}</Label>
      <p className="num mt-1 break-words text-4xl font-semibold text-gold min-[400px]:text-5xl">{formatUsd(pool.prizePot)}</p>
      <p className="mt-1 text-xs text-gold/90">
        {emptyPot && featured
          ? "On this devnet demo a sponsor adds the next prize, in test tokens, once someone is saving."
          : "Demo prize funded separately with test tokens. Lending yield is planned."}
      </p>
      <div className="mt-5">
        <Label>{pool.status === "drawing" ? "Drawing now" : "Next draw in"}</Label>
        <div className="mt-2">
          {pool.status === "drawing" ? (
            <Link href={paths.live} className="font-semibold text-gold underline">
              Watch the live draw →
            </Link>
          ) : (
            <Countdown
              target={pool.nextDrawAt}
              size="md"
              doneLabel={
                pool.totalPrincipal === ZERO ? (
                  "Waiting for savers"
                ) : emptyPot ? (
                  "Waiting for a prize"
                ) : (
                  <Link href={paths.live} className="hover:underline">
                    The draw is ready to run →
                  </Link>
                )
              }
            />
          )}
        </div>
      </div>
      <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-gold">
        <Link href={paths.live} className="hover:underline">
          Open the live draw page
        </Link>
        <Link href={paths.fund} className="hover:underline">
          Add to the prize
        </Link>
      </div>
    </Card>
  );
}

/** "Get test dollars" with its result; a failure keeps the button, so trying again is one tap. */
function useFaucet(pool: PoolView) {
  const { getTestDollars } = useSaverActions();
  const { mutate } = useSWRConfig();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
    },
    [],
  );

  async function run() {
    setBusy(true);
    setResult(null);
    const res = await getTestDollars(pool);
    setResult(res);
    setBusy(false);
    if (res.ok) {
      // The RPC can lag a few seconds behind the transfer: look at the balance again shortly.
      const again = () => void mutate((key) => Array.isArray(key) && (key[0] === "wallet" || key[0] === "demo:wallet"));
      timers.current.push(setTimeout(again, 2_500), setTimeout(again, 6_000), setTimeout(again, 12_000));
    }
  }

  return { busy, result, run };
}

function TestDollars({ walletDollars, pool }: { walletDollars: bigint | undefined; pool: PoolView }) {
  const faucet = useFaucet(pool);
  return (
    <Card>
      <div className="flex flex-col gap-3 min-[420px]:flex-row min-[420px]:items-start min-[420px]:justify-between">
        <div className="min-w-0">
          <Label>In your account, not saved yet</Label>
          <p className="num mt-1 text-2xl font-semibold">
            {walletDollars === undefined ? <Skeleton className="h-7 w-20" /> : formatUsd(walletDollars)}
          </p>
        </div>
        <Button variant="secondary" className="min-h-11 shrink-0 self-start px-4 text-sm" busy={faucet.busy} onClick={() => void faucet.run()}>
          {faucet.result && !faucet.result.ok ? "Try again" : "Get test dollars"}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted">Test network only: these dollars have no real value.</p>
      {faucet.result && (
        <div className="mt-3">
          <Notice tone={faucet.result.ok ? "success" : "error"}>
            {currentCopy(faucet.result.message)} {faucet.result.ok && <TxLink signature={faucet.result.signature} />}
          </Notice>
        </div>
      )}
    </Card>
  );
}

/** "1. Get test dollars → 2. Save $2 → 3. See when your savings count", above the balance for an empty account. */
function FirstSaveGuide({ step, pool }: { step: OnboardingStep; pool: PoolView }) {
  const faucet = useFaucet(pool);
  const { session } = useSession();
  const saving = step.step === "save";
  const first = formatUsdShort(FIRST_SAVE);
  const steps = [
    {
      title: "Get test dollars",
      body: "Test USDC from the devnet faucet. It has no real value.",
      state: saving ? "done" : "current",
    },
    {
      title: `Save ${first}`,
      body:
        session?.kind === "pollar"
          ? "With the form below. Savers pay no gas (Pollar sponsors it)."
          : session?.kind === "phantom"
            ? "With the form below. Phantom asks you to approve it."
            : "With the form below.",
      state: saving ? "current" : "next",
    },
    {
      title: "See when your savings count",
      body:
        pool.round === 0
          ? "Before the first draw, every dollar counts right away."
          : `Money held through a full round counts: a deposit now counts from draw #${pool.round + 2}.`,
      state: "next",
    },
  ] as const;

  return (
    <Card className="border-brand/30">
      <h2 className="text-lg font-semibold">Try your first save</h2>
      <ol className="mt-4 grid gap-3 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li
            key={s.title}
            aria-current={s.state === "current" ? "step" : undefined}
            className={cx(
              "flex gap-3 rounded-2xl border p-3 sm:flex-col sm:gap-2",
              s.state === "current" ? "border-brand bg-brand-soft" : "border-line bg-paper",
            )}
          >
            <span
              className={cx(
                "grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold",
                s.state === "next" ? "bg-line text-ink" : "bg-brand text-white",
              )}
            >
              {s.state === "done" ? "✓" : i + 1}
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">{s.title}</span>
              <span className="mt-0.5 block text-xs text-muted">{s.body}</span>
            </span>
          </li>
        ))}
      </ol>

      <div className="mt-4">
        {step.step === "checking" && (
          <p className="inline-flex items-center gap-2 text-sm text-muted">
            <Spinner /> Checking your account…
          </p>
        )}
        {step.step === "get-dollars" && (
          <Button busy={faucet.busy} onClick={() => void faucet.run()}>
            {faucet.result && !faucet.result.ok ? "Try again" : "Get test dollars"}
          </Button>
        )}
        {saving && (
          <p className="text-sm font-medium text-brand-deep">
            Your test dollars are ready.{" "}
            <a href={`#${SAVE_FORM_ID}`} className="underline underline-offset-2">
              Save {first} to try the demo
            </a>
            .
          </p>
        )}
      </div>
      {faucet.result && step.step === "get-dollars" && (
        <div className="mt-3">
          <Notice tone={faucet.result.ok ? "info" : "error"}>
            {faucet.result.ok ? (
              <span className="inline-flex flex-wrap items-center gap-x-2">
                <Spinner /> {currentCopy(faucet.result.message)} They show up here in a few seconds.
                <TxLink signature={faucet.result.signature} />
              </span>
            ) : (
              currentCopy(faucet.result.message)
            )}
          </Notice>
        </div>
      )}
    </Card>
  );
}

/** Google-login payments sent through the fallback (the server's deposit address) but not credited yet. */
function PendingDeposits({ address }: { address: string }) {
  const { poolId } = useCircle();
  const pending = usePendingCredits(address).filter((p) => pendingPoolId(p) === poolId);
  const { creditPayment } = useSaverActions();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  if (pending.length === 0) return null;
  const total = pending.reduce((sum, p) => sum + (/^\d{1,20}$/.test(p.amount) ? BigInt(p.amount) : ZERO), ZERO);
  return (
    <Notice tone="pending">
      <p className="font-semibold">Payment received; savings not credited yet.</p>
      <p className="mt-1">
        <span className="num font-semibold">{formatUsd(total)}</span> reached LuckySave&apos;s deposit address
        {pending.length > 1 ? ` in ${pending.length} payments` : ""} and is waiting to be added to your savings. Tap
        “Finish deposit”. Do not send the payment again.
      </p>
      <Button
        variant="secondary"
        className="mt-3 min-h-11 px-4 text-sm"
        busy={busy}
        onClick={async () => {
          setBusy(true);
          let last: ActionResult | null = null;
          for (const p of pending) last = await creditPayment(p.signature, p.amount, pendingPoolId(p));
          setResult(last);
          setBusy(false);
        }}
      >
        Finish deposit
      </Button>
      {result && <p className="mt-2">{currentCopy(result.message)}</p>}
    </Notice>
  );
}

/**
 * Dollars paid into the saver's deposit box but not in their savings yet: a
 * payment still landing, one held back by a draw, less than $1, or a full
 * circle. Only `sweep_deposit` can move them, and only into this saver's
 * savings. Shown as pending, never as saved.
 */
function DepositBoxNotice({ pool, address }: { pool: PoolView; address: string }) {
  const { data: waiting } = useDepositBox(address, pool);
  const { sweepDepositBox } = useSaverActions();
  const { paths } = useCircle();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const box = depositBoxState(pool, address, waiting);

  if (box.kind === "empty") {
    return result?.ok ? <Notice tone="success">{currentCopy(result.message)}</Notice> : null;
  }

  const amount = <span className="num font-semibold">{formatUsd(box.amount)}</span>;
  return (
    <Notice tone="pending">
      <p className="font-semibold">
        {box.kind === "full" ? "This circle is full." : "Payment received; savings not credited yet."}
      </p>
      <p className="mt-1">
        {box.kind === "drawing" && (
          <>
            Your {amount} of test tokens is waiting in your deposit box. When the draw finishes, tap “Finish deposit”. Do
            not send the payment again.{" "}
            <Link href={paths.live} className="font-semibold text-brand underline-offset-2 hover:underline">
              View draw status
            </Link>
          </>
        )}
        {box.kind === "below-minimum" && (
          <>
            Your {amount} is waiting in your deposit box. Savings start at $1: save at least {formatUsd(box.missing)} more
            and it all goes in together.
          </>
        )}
        {box.kind === "full" && (
          <>
            Your {amount} of test tokens is waiting for a place ({MAX_SAVERS} savers is the limit); this prototype cannot
            return them directly from the deposit box.
          </>
        )}
        {box.kind === "ready" && (
          <>
            Your {amount} of test tokens is waiting in your deposit box. Tap “Finish deposit” to add it to your savings. Do
            not send the payment again.
          </>
        )}
      </p>
      {box.kind === "ready" && (
        <Button
          variant="secondary"
          className="mt-3 min-h-11 px-4 text-sm"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            setResult(await sweepDepositBox(pool));
            setBusy(false);
          }}
        >
          Finish deposit
        </Button>
      )}
      {result && !result.ok && <p className="mt-2 font-medium text-danger">{currentCopy(result.message)}</p>}
    </Notice>
  );
}

/**
 * docs/SPEC.md "Prize circles": Google-login saving is offered only in circles
 * whose relayer is the app's key, and in circles someone else created, savers
 * are told that its creator is trusted.
 */
export function GoogleSavingNotice({ pool }: { pool: PoolView }) {
  const { session } = useSession();
  const { data: appConfig } = useAppConfig();
  const { featured } = useCircle();
  if (session?.kind !== "pollar" || !appConfig) return null;
  if (!appConfig.relayer || pool.relayer !== appConfig.relayer) {
    return (
      <Notice tone="info">
        This circle uses its own server key, so saving with Google sign-in isn&apos;t available here. Connect Phantom to save
        in it, or pick a circle marked “Google sign-in”.
      </Notice>
    );
  }
  if (!featured && pool.authority !== appConfig.relayer) {
    return (
      <Notice tone="info">
        You&apos;re saving with Google sign-in in a circle someone else created. Your deposits go through your own deposit
        box, so they can only become your savings, and withdrawals only go to your own account. But Google sign-in
        withdrawals rely on this circle keeping LuckySave&apos;s server key, which its creator could change, so save here
        only with people you trust.
      </Notice>
    );
  }
  return null;
}

// "Switch Phantom to devnet", shown once per browser (a per-viewer convenience; in memory if storage is blocked).
const DEVNET_HINT_KEY = "luckysave:phantom-devnet-hint-seen";
const hintListeners = new Set<() => void>();
let hintDismissed = false;

function hintSeen(): boolean {
  if (hintDismissed) return true;
  try {
    return window.localStorage.getItem(DEVNET_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

function dismissHint() {
  hintDismissed = true;
  try {
    window.localStorage.setItem(DEVNET_HINT_KEY, "1");
  } catch {
    // storage unavailable: remembered until the page reloads
  }
  hintListeners.forEach((l) => l());
}

function subscribeHint(cb: () => void) {
  hintListeners.add(cb);
  return () => {
    hintListeners.delete(cb);
  };
}

/** Phantom starts on mainnet, where LuckySave's devnet transactions fail with confusing errors. */
function PhantomDevnetHint() {
  const seen = useSyncExternalStore(subscribeHint, hintSeen, () => true);
  if (seen || isMockMode) return null;
  return (
    <Notice tone="info">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          LuckySave runs on Solana&apos;s test network. In Phantom, turn it on: {PHANTOM_DEVNET_HINT}.
        </span>
        <Button variant="secondary" className="min-h-10 px-3 text-sm" onClick={dismissHint}>
          Got it
        </Button>
      </div>
    </Notice>
  );
}

/** After this long without a wallet address, a Google account's setup is probably stuck. */
const SLOW_SETUP_MS = 20_000;

/** Pollar creates the Google account's wallet on first sign-in; say so, and offer a way out if it stalls. */
function AccountSetupNotice() {
  const { signOut } = useSession();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_SETUP_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) {
    return (
      <Notice tone="info">
        <span className="inline-flex items-center gap-2">
          <Spinner /> Setting up your account. This takes a few seconds the first time.
        </span>
      </Notice>
    );
  }
  return (
    <Notice tone="info">
      <p>Account setup is taking longer than expected. Check your connection or try signing in again.</p>
      <Button variant="secondary" className="mt-3 min-h-11 px-4 text-sm" onClick={signOut}>
        Sign out to try again
      </Button>
    </Notice>
  );
}

export function SessionNotices({ session }: { session: Session }) {
  const { pollar } = useSession();
  const address = session.address;
  return (
    <>
      {session.kind === "phantom" && <PhantomDevnetHint />}
      {session.kind === "pollar" && !address && <AccountSetupNotice />}
      {session.kind === "pollar" && address && !pollar.verified && <Notice tone="info">Restoring your session…</Notice>}
      {session.kind === "pollar" && address && <PendingDeposits address={address} />}
    </>
  );
}

/**
 * The signed-in saver's part of a circle: a first-save guide for an empty
 * account, balance and chance, add or withdraw, test dollars and history.
 * Reads the circle from context (featured by default).
 */
export function SaverSection({ showPrize = true, showDetails = true }: { showPrize?: boolean; showDetails?: boolean }) {
  const { session } = useSession();
  const { data: pool, error } = usePool();
  const { poolId } = useCircle();
  const address = session?.address ?? null;
  const google = session?.kind === "pollar";
  const { data: walletDollars } = useWalletDollars(address, pool?.mint);
  const { data: waiting } = useDepositBox(google ? address : null, pool);
  const pendingCredits = usePendingCredits(google ? address : null).filter((p) => pendingPoolId(p) === poolId).length;

  if (!session) return null;
  if (pool === null || (error && !pool)) return <PoolUnavailable error={error} />;
  if (!pool || !address) {
    return (
      <Card>
        <Skeleton className="h-6 w-32" />
        <Skeleton className="mt-3 h-14 w-56 max-w-full" />
      </Card>
    );
  }
  const savings = pool.savers.find((s) => s.owner === address)?.balance ?? ZERO;
  const guide = onboardingStep({ walletDollars, savings, waiting, pendingCredits });
  return (
    <>
      {error && <StaleDataNotice />}
      <GoogleSavingNotice pool={pool} />
      {google && <DepositBoxNotice pool={pool} address={address} />}
      {guide && <FirstSaveGuide step={guide} pool={pool} />}
      {showPrize ? (
        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <BalanceCard pool={pool} address={address} />
          <PrizeCard pool={pool} />
        </div>
      ) : (
        <BalanceCard pool={pool} address={address} />
      )}
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div id={SAVE_FORM_ID} className="min-w-0 scroll-mt-24">
          <MoneyPanel
            pool={pool}
            walletDollars={walletDollars}
            savings={savings}
            suggested={guide?.step === "save" ? guide.suggested : null}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {!guide && <TestDollars walletDollars={walletDollars} pool={pool} />}
          <MyHistory address={address} />
        </div>
      </div>
      {showDetails && <OnChainDetails session={session} pool={pool} />}
    </>
  );
}

/**
 * Pollar's own wallet windows (balance, receive by QR code, history, devices), for Google savers only.
 * Loaded on demand with the SDK's modal stylesheet, so nobody else downloads either.
 */
const PollarAccountBar = dynamic(() => import("./PollarAccountBar").then((m) => m.PollarAccountBar), {
  ssr: false,
  loading: () => (
    <Card className="p-4">
      <Skeleton className="h-5 w-48 max-w-full" />
      <Skeleton className="mt-3 h-14 w-full" />
    </Card>
  ),
});

/** /app: the saver's dashboard for the featured circle (or the circle in context). */
export function Dashboard() {
  const { session } = useSession();
  if (!session) return <SignedOut />;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6 sm:py-10">
      <AccountBar session={session} />
      {session.kind === "pollar" && session.address && <PollarAccountBar />}
      <SessionNotices session={session} />
      <LiveDrawBanner />
      <SaverSection />
    </div>
  );
}
