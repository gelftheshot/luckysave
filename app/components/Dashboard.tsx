"use client";

import Link from "next/link";
import { useState } from "react";
import { usePendingCredits, useSaverActions, type ActionResult } from "@/lib/actions";
import { formatChance, formatUsd } from "@/lib/format";
import { usePool, useWalletDollars } from "@/lib/hooks";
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

function SignedOut() {
  return (
    <div className="mx-auto max-w-md py-10">
      <Card className="p-6 sm:p-8">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in to start saving</h1>
        <p className="mt-2 text-muted">Use your Google account (no crypto wallet needed) or connect Phantom.</p>
        <div className="mt-6">
          <SignInButtons stay />
        </div>
      </Card>
    </div>
  );
}

function AccountBar({ session }: { session: Session }) {
  const { signOut } = useSession();
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-muted">Signed in as</p>
        <p className="truncate font-semibold">{session.label}</p>
      </div>
      <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={signOut}>
        Sign out
      </Button>
    </div>
  );
}

function BalanceCard({ pool, address }: { pool: PoolView; address: string }) {
  const me = pool.savers.find((s) => s.owner === address);
  const balance = me?.balance ?? BigInt(0);
  const total = pool.status === "drawing" ? pool.snapshotTotal : pool.totalPrincipal;
  return (
    <Card className="bg-brand-deep text-white">
      <p className="text-sm font-medium text-white/70">Your savings</p>
      <p className="num mt-1 text-5xl font-semibold sm:text-6xl">{formatUsd(balance)}</p>
      <div className="mt-6 grid grid-cols-2 gap-4 border-t border-white/15 pt-5">
        <div>
          <p className="text-sm text-white/70">Your chance this round</p>
          <p className="num mt-1 text-4xl font-semibold text-gold-bright">{formatChance(balance, total)}</p>
        </div>
        <div>
          <p className="text-sm text-white/70">Won so far</p>
          <p className="num mt-1 text-4xl font-semibold">{formatUsd(me?.totalWon ?? BigInt(0), { cents: false })}</p>
        </div>
      </div>
      <p className="mt-4 text-sm text-white/70">
        {balance > BigInt(0)
          ? "Every dollar you save is a ticket in the weekly draw. Your money stays yours."
          : "Add money to get your first tickets for this week's draw."}
      </p>
    </Card>
  );
}

function PrizeCard({ pool }: { pool: PoolView }) {
  return (
    <Card className="bg-gold-soft">
      <Label>This week&apos;s prize</Label>
      <p className="num mt-1 text-5xl font-semibold text-gold">{formatUsd(pool.prizePot)}</p>
      <div className="mt-5">
        <Label>{pool.status === "drawing" ? "Drawing now" : "Next draw in"}</Label>
        <div className="mt-2">
          {pool.status === "drawing" ? (
            <Link href="/live" className="font-semibold text-gold underline">
              Watch the live draw →
            </Link>
          ) : (
            <Countdown target={pool.nextDrawAt} size="md" doneLabel="Draw is ready to run" />
          )}
        </div>
      </div>
      <Link href="/live" className="mt-5 inline-block text-sm font-semibold text-gold hover:underline">
        Open the live draw page
      </Link>
    </Card>
  );
}

function TestDollars({ walletDollars }: { walletDollars: bigint | undefined }) {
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
            setResult(await getTestDollars());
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

function PendingDeposits({ address }: { address: string }) {
  const pending = usePendingCredits(address);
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
            for (const p of pending) last = await creditPayment(p.signature, p.amount);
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

export function Dashboard() {
  const { session, pollar } = useSession();
  const { data: pool, error } = usePool();
  const address = session?.address ?? null;
  const { data: walletDollars } = useWalletDollars(address, pool?.mint);

  if (!session) return <SignedOut />;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6 sm:py-10">
      <AccountBar session={session} />
      {session.kind === "pollar" && !address && (
        <Notice tone="info">
          <span className="inline-flex items-center gap-2">
            <Spinner /> Setting up your account. This takes a few seconds the first time.
          </span>
        </Notice>
      )}
      {session.kind === "pollar" && address && !pollar.verified && <Notice tone="info">Restoring your session…</Notice>}
      {session.kind === "pollar" && address && <PendingDeposits address={address} />}
      <LiveDrawBanner />

      {pool === null || (error && !pool) ? (
        <PoolUnavailable error={error} />
      ) : !pool || !address ? (
        <Card>
          <Skeleton className="h-6 w-32" />
          <Skeleton className="mt-3 h-14 w-56" />
        </Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <BalanceCard pool={pool} address={address} />
            <PrizeCard pool={pool} />
          </div>
          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <MoneyPanel
              pool={pool}
              walletDollars={walletDollars}
              savings={pool.savers.find((s) => s.owner === address)?.balance ?? BigInt(0)}
            />
            <div className="flex flex-col gap-4">
              <TestDollars walletDollars={walletDollars} />
              <MyHistory address={address} />
            </div>
          </div>
          <OnChainDetails session={session} pool={pool} />
        </>
      )}
    </div>
  );
}
