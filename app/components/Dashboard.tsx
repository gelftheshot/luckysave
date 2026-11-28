"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { pendingPoolId, usePendingCredits, useSaverActions, type ActionResult } from "@/lib/actions";
import { useCircle } from "@/lib/circle-context";
import { chanceOf, chanceView, prizeLabel } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { MAX_SAVERS, MIN_DEPOSIT } from "@/lib/constants";
import { PHANTOM_DEVNET_HINT } from "@/lib/errors";
import { formatChance, formatUsd, formatUsdShort } from "@/lib/format";
import { useAppConfig, useDepositBox, usePool, useWalletDollars } from "@/lib/hooks";
import type { PoolView } from "@/lib/program";
import { useSession, type Session } from "@/lib/session";
import { Countdown } from "./Countdown";
import { OnChainDetails } from "./Details";
import { MyHistory } from "./History";
import { LiveDrawBanner } from "./LiveDrawBanner";
import { MoneyPanel } from "./MoneyPanel";
import { PoolUnavailable } from "./PoolStats";
import { SignInButtons } from "./SignInButtons";
import { Button, Card, Label, Notice, Skeleton, Spinner, TxLink } from "./ui";

const ZERO = BigInt(0);

export function SignedOut({ compact = false }: { compact?: boolean }) {
  const Heading = compact ? "h2" : "h1";
  const card = (
    <Card className="p-6 sm:p-8">
      <Heading className="text-2xl font-semibold tracking-tight">Sign in to start saving</Heading>
      <p className="mt-2 text-muted">Use your Google account (no crypto wallet needed) or connect Phantom.</p>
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
  const allNew = pool.round > 0 && c.total === ZERO && pool.totalPrincipal > ZERO;

  let footnote: string;
  if (pool.round === 0) footnote = "Before the first draw, every dollar you save counts right away. Your money stays yours.";
  else if (allNew) footnote = "All the money here arrived after the last draw, so the next draw moves back one round. Then every dollar counts.";
  else footnote = `Your chance counts money held since draw #${pool.round}. New deposits count from draw #${next + 1}.`;

  const view = chanceView(pool, address);

  return (
    <Card className="bg-brand-deep text-white">
      <p className="text-sm font-medium text-white/70">Your savings</p>
      <p className="num mt-1 text-5xl font-semibold sm:text-6xl">{formatUsd(c.balance)}</p>
      <div className="mt-6 grid grid-cols-2 gap-4 border-t border-white/15 pt-5">
        <div>
          {view.kind === "waiting" ? (
            <>
              <p className="text-sm text-white/70">Your chance</p>
              <p className="mt-1 text-xl font-semibold leading-tight text-gold-bright sm:text-2xl">
                Counts from draw #{view.countsFrom}
              </p>
              <p className="mt-1 text-xs text-white/70">
                About <span className="num font-semibold">{formatChance(view.estimate.share, view.estimate.total)}</span> then,
                if nothing changes (an estimate).
              </p>
            </>
          ) : (
            <>
              <p className="text-sm text-white/70">Your chance in draw #{next}</p>
              <p className="num mt-1 text-4xl font-semibold text-gold-bright">
                {view.kind === "alone" ? "100%" : view.kind === "counting" ? formatChance(view.share, view.total) : "0%"}
              </p>
              {view.kind === "alone" && <p className="mt-1 text-xs text-white/70">You&apos;re the only saver so far.</p>}
            </>
          )}
        </div>
        <div>
          <p className="text-sm text-white/70">Won so far</p>
          <p className="num mt-1 text-4xl font-semibold">{formatUsdShort(me?.totalWon ?? ZERO)}</p>
        </div>
      </div>
      {view.kind === "counting" && c.pending > ZERO && !allNew && (
        <p className="mt-4 rounded-2xl bg-white/10 px-3 py-2 text-sm">
          <span className="num font-semibold">{formatUsd(c.pending)}</span> you added since draw #{pool.round} starts counting in
          draw #{next + 1}.
        </p>
      )}
      <p className="mt-4 text-sm text-white/70">{c.balance > ZERO || pool.round > 0 ? footnote : "Add money to get your first tickets."}</p>
    </Card>
  );
}

function PrizeCard({ pool }: { pool: PoolView }) {
  const { paths, featured } = useCircle();
  const emptyPot = pool.prizePot === ZERO;
  return (
    <Card className="bg-gold-soft">
      <Label>{prizeLabel(pool.drawIntervalSecs)}</Label>
      <p className="num mt-1 text-5xl font-semibold text-gold">{formatUsd(pool.prizePot)}</p>
      <p className="mt-1 text-xs text-gold/90">
        {emptyPot && featured
          ? "On this devnet demo a sponsor adds the next prize once someone is saving."
          : "Sponsor-funded on devnet; on mainnet, interest on the savings."}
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

function TestDollars({ walletDollars, pool }: { walletDollars: bigint | undefined; pool: PoolView }) {
  const { getTestDollars } = useSaverActions();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div>
          <Label>In your account, not saved yet</Label>
          <p className="num mt-1 text-2xl font-semibold">
            {walletDollars === undefined ? <Skeleton className="h-7 w-20" /> : formatUsd(walletDollars)}
          </p>
        </div>
        <Button
          variant="secondary"
          className="min-h-10 shrink-0 px-4 text-sm"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            setResult(await getTestDollars(pool));
            setBusy(false);
          }}
        >
          Get test dollars
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted">Test network only: these dollars have no real value.</p>
      {result && (
        <div className="mt-3">
          <Notice tone={result.ok ? "success" : "error"}>
            {result.message} {result.ok && <TxLink signature={result.signature} />}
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
  return (
    <Notice tone="info">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          {pending.length === 1 ? "One deposit is" : `${pending.length} deposits are`} on the way to your savings.
        </span>
        <Button
          variant="secondary"
          className="min-h-9 px-3 text-sm"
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
      </div>
      {result && <p className="mt-2">{result.message}</p>}
    </Notice>
  );
}

/**
 * Dollars paid into the saver's deposit box but not in their savings yet: a
 * payment still landing, one held back by a draw, less than $1, or a full
 * circle. Only `sweep_deposit` can move them, and only into this saver's
 * savings, so the money is safe while it waits.
 */
function DepositBoxNotice({ pool, address }: { pool: PoolView; address: string }) {
  const { data: waiting } = useDepositBox(address, pool);
  const { sweepDepositBox } = useSaverActions();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const amount = waiting ?? ZERO;
  if (amount === ZERO) {
    return result?.ok ? <Notice tone="success">{result.message}</Notice> : null;
  }

  const full = !pool.savers.some((s) => s.owner === address) && pool.savers.length >= MAX_SAVERS;
  let why: string;
  let canAdd = false;
  if (pool.status === "drawing") why = "A draw is running, so it's added right after it.";
  else if (amount < MIN_DEPOSIT) why = `Savings start at $1: add at least ${formatUsd(MIN_DEPOSIT - amount)} more and it's all added together.`;
  else if (full) why = `This circle is full (${MAX_SAVERS} savers), so it waits until a place frees up.`;
  else {
    why = "It only ever goes into your savings.";
    canAdd = true;
  }

  return (
    <Notice tone="info">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          <span className="num font-semibold">{formatUsd(amount)}</span> is waiting in your deposit box. {why}
        </span>
        {canAdd && (
          <Button
            variant="secondary"
            className="min-h-9 px-3 text-sm"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              setResult(await sweepDepositBox(pool));
              setBusy(false);
            }}
          >
            Add it to my savings
          </Button>
        )}
      </div>
      {result && <p className="mt-2">{result.message}</p>}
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
        <Button variant="secondary" className="min-h-9 px-3 text-sm" onClick={dismissHint}>
          Got it
        </Button>
      </div>
    </Notice>
  );
}

export function SessionNotices({ session }: { session: Session }) {
  const { pollar } = useSession();
  const address = session.address;
  return (
    <>
      {session.kind === "phantom" && <PhantomDevnetHint />}
      {session.kind === "pollar" && !address && (
        <Notice tone="info">
          <span className="inline-flex items-center gap-2">
            <Spinner /> Setting up your account. This takes a few seconds the first time.
          </span>
        </Notice>
      )}
      {session.kind === "pollar" && address && !pollar.verified && <Notice tone="info">Restoring your session…</Notice>}
      {session.kind === "pollar" && address && <PendingDeposits address={address} />}
    </>
  );
}

/**
 * The signed-in saver's part of a circle: balance and chance, add or withdraw,
 * test dollars and history. Reads the circle from context (featured by default).
 */
export function SaverSection({ showPrize = true, showDetails = true }: { showPrize?: boolean; showDetails?: boolean }) {
  const { session } = useSession();
  const { data: pool, error } = usePool();
  const address = session?.address ?? null;
  const { data: walletDollars } = useWalletDollars(address, pool?.mint);

  if (!session) return null;
  if (pool === null || (error && !pool)) return <PoolUnavailable error={error} />;
  if (!pool || !address) {
    return (
      <Card>
        <Skeleton className="h-6 w-32" />
        <Skeleton className="mt-3 h-14 w-56" />
      </Card>
    );
  }
  const savings = pool.savers.find((s) => s.owner === address)?.balance ?? ZERO;
  return (
    <>
      <GoogleSavingNotice pool={pool} />
      {session.kind === "pollar" && <DepositBoxNotice pool={pool} address={address} />}
      {showPrize ? (
        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <BalanceCard pool={pool} address={address} />
          <PrizeCard pool={pool} />
        </div>
      ) : (
        <BalanceCard pool={pool} address={address} />
      )}
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <MoneyPanel pool={pool} walletDollars={walletDollars} savings={savings} />
        <div className="flex flex-col gap-4">
          <TestDollars walletDollars={walletDollars} pool={pool} />
          <MyHistory address={address} />
        </div>
      </div>
      {showDetails && <OnChainDetails session={session} pool={pool} />}
    </>
  );
}

/** /app: the saver's dashboard for the featured circle (or the circle in context). */
export function Dashboard() {
  const { session } = useSession();
  if (!session) return <SignedOut />;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6 sm:py-10">
      <AccountBar session={session} />
      <SessionNotices session={session} />
      <LiveDrawBanner />
      <SaverSection />
    </div>
  );
}
