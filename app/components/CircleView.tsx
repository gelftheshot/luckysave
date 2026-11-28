"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { CircleProvider, useCircle } from "@/lib/circle-context";
import { circleTitle, cleanName, describeInterval } from "@/lib/circles";
import { isAppMint, isMockMode } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { useAppConfig, usePool } from "@/lib/hooks";
import type { PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { BlinkPreview } from "./BlinkPreview";
import { AccountBar, SaverSection, SessionNotices, SignedOut } from "./Dashboard";
import { OnChainDetails } from "./Details";
import { DrawsList } from "./Draws";
import { FundPrizeCard, SponsoredBy } from "./FundPrize";
import { LiveDraw } from "./LiveDraw";
import { LiveDrawBanner } from "./LiveDrawBanner";
import { PoolStats } from "./PoolStats";
import { ShareBlink } from "./ShareBlink";
import { Badge, Card, Notice, Skeleton, Spinner } from "./ui";
import { RecentWinners } from "./WinnersWall";

/** True once `ms` have passed since mount while `active` (a just-created circle that still isn't visible). */
function useTakingLong(active: boolean, ms: number): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return active && slow;
}

function CircleHeader({ pool }: { pool: PoolView }) {
  const { session } = useSession();
  const { data: appConfig } = useAppConfig();
  const { featured } = useCircle();
  const mine = session?.address === pool.creator;
  const googleOk = appConfig ? appConfig.relayer !== null && pool.relayer === appConfig.relayer : null;
  return (
    <header>
      <Link href="/circles" className="text-sm font-semibold text-brand hover:underline">
        ← All circles
      </Link>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {featured && <Badge tone="brand">LuckySave&apos;s main circle</Badge>}
        {mine && <Badge tone="gold">You started this circle</Badge>}
        {googleOk === true && <Badge>Join with Google or Phantom</Badge>}
        {googleOk === false && <Badge>Join with Phantom</Badge>}
      </div>
      <h1 className="mt-3 break-words text-3xl font-semibold tracking-tight sm:text-5xl">{circleTitle(pool)}</h1>
      <p className="mt-2 text-muted">
        Draws {describeInterval(pool.drawIntervalSecs)} · started by {mine ? "you" : shortAddress(pool.creator)} ·{" "}
        <span className="whitespace-nowrap">Circle #{pool.poolId.toString()}</span>
      </p>
      {!featured && (
        <p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted">
          Circle names are chosen by their creators and aren&apos;t checked. The circle number in your invite link is what
          identifies this circle.
        </p>
      )}
    </header>
  );
}

/**
 * Scrolls to the link's #section (#blink, #draw, #draws, #fund) once `ready`: those sections only
 * exist after the circle loads in the browser, so the browser's own jump found nothing.
 */
function useScrollToHash(ready: boolean) {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!ready || !id) return;
    const frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [ready]);
}

function CircleBody({ created, qr }: { created: boolean; qr?: ReactNode }) {
  const { data: pool, error, mutate } = usePool();
  const { session } = useSession();
  const slowSetup = useTakingLong(pool === null && created, 30_000);
  useScrollToHash(Boolean(pool));

  if (pool === null || (error && !pool)) {
    if (pool === null && created) {
      if (slowSetup) {
        return (
          <Card>
            <p className="font-semibold">Your transaction was submitted, but we haven&apos;t loaded the circle yet.</p>
            <p className="mt-1 text-sm text-muted">
              The network may be slow to show it. Don&apos;t create it again: try loading it once more in a moment.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void mutate()}
                className="inline-flex min-h-10 items-center rounded-xl border border-line bg-white px-4 text-sm font-semibold hover:border-ink/30"
              >
                Try again
              </button>
              <Link href="/circles" className="inline-flex min-h-10 items-center px-2 text-sm font-semibold text-brand hover:underline">
                Browse circles
              </Link>
            </div>
          </Card>
        );
      }
      return (
        <Card>
          <p className="inline-flex items-center gap-2 font-semibold">
            <Spinner /> Setting up your circle…
          </p>
          <p className="mt-1 text-sm text-muted">The network can take a few seconds to show a new circle.</p>
        </Card>
      );
    }
    return (
      <Card>
        <p className="font-semibold">{error ? "We couldn't reach this circle right now." : "This circle doesn't exist on this network."}</p>
        <p className="mt-1 text-sm text-muted">
          {error ? "Check your connection; we'll keep trying." : "Check the link you were sent, or browse the circles."}
        </p>
        <Link href="/circles" className="mt-4 inline-block font-semibold text-brand hover:underline">
          Browse circles
        </Link>
      </Card>
    );
  }
  if (!pool) {
    return (
      <Card>
        <Skeleton className="h-10 w-64 max-w-full" />
        <Skeleton className="mt-4 h-5 w-80 max-w-full" />
        <Skeleton className="mt-8 h-40 w-full" />
      </Card>
    );
  }

  return (
    <>
      <CircleHeader pool={pool} />
      {/* Anyone can create a circle with a token they mint themselves: say so before any "$" on this page. */}
      {!isMockMode && !isAppMint(pool.mint) && (
        <Notice tone="info">
          This circle saves a token other than LuckySave&apos;s test dollars, so its amounts are not dollars, even where this
          page shows a $ sign.
        </Notice>
      )}
      {created && (
        <Notice tone="success">
          Your circle is ready. Share the invite link so family and friends can join
          {pool.prizePot > BigInt(0) ? "." : ", and add a prize so the first draw has something to win."}
        </Notice>
      )}
      <LiveDrawBanner />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="flex min-w-0 flex-col gap-4">
          <PoolStats />
          <SponsoredBy pool={pool} />
        </div>
        <Card>
          <h2 className="text-lg font-semibold">Invite people</h2>
          <p className="mt-1 mb-4 text-sm text-muted">
            Everyone who saves here has a chance at each prize and can withdraw while the circle is open (saving and
            withdrawals pause during a draw). Deposits are never used for prizes.
          </p>
          <ShareBlink poolId={pool.poolId} name={cleanName(pool.name) || null} />
          {qr && <div className="mt-4">{qr}</div>}
        </Card>
      </div>

      <RecentWinners />

      <div id="blink" className="scroll-mt-20">
        <BlinkPreview poolId={pool.poolId} />
      </div>

      <section id="draw" className="scroll-mt-20 empty:hidden" aria-label="Draw">
        <LiveDraw compact />
      </section>

      <section className="flex flex-col gap-4" aria-label="Your savings">
        <h2 className="mt-4 text-2xl font-semibold tracking-tight">Your savings in this circle</h2>
        {session ? (
          <>
            <AccountBar session={session} />
            <SessionNotices session={session} />
            <SaverSection showPrize={false} showDetails={false} />
          </>
        ) : (
          <SignedOut compact />
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <div id="fund" className="scroll-mt-20">
          <FundPrizeCard pool={pool} />
        </div>
        <section id="draws" className="scroll-mt-20" aria-label="Past draws">
          <h2 className="mb-3 text-lg font-semibold">Past draws</h2>
          <DrawsList />
        </section>
      </div>

      <OnChainDetails session={session} pool={pool} />
      {isMockMode && <p className="text-xs text-muted">Demo mode: sample circle data, kept in this browser tab only.</p>}
    </>
  );
}

/**
 * /c/<id>: one prize circle, with the same dashboard, live draw and draw list as the featured circle.
 * `qr` is the join QR code, rendered on the server (components/JoinQr) and shown under the share buttons.
 */
export function CirclePage({ poolId, created, qr }: { poolId: string; created: boolean; qr?: ReactNode }) {
  return (
    <CircleProvider poolId={BigInt(poolId)}>
      <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6 sm:py-10">
        <CircleBody created={created} qr={qr} />
      </div>
    </CircleProvider>
  );
}
