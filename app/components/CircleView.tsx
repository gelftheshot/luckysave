"use client";

import Link from "next/link";
import { CircleProvider, useCircle } from "@/lib/circle-context";
import { circleTitle, cleanName, describeInterval } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { shortAddress } from "@/lib/format";
import { useAppConfig, usePool } from "@/lib/hooks";
import type { PoolView } from "@/lib/program";
import { useSession } from "@/lib/session";
import { BlinkPreview } from "./BlinkPreview";
import { AccountBar, SaverSection, SessionNotices, SignedOut } from "./Dashboard";
import { OnChainDetails } from "./Details";
import { DrawsList } from "./Draws";
import { FundPrizeCard } from "./FundPrize";
import { LiveDraw } from "./LiveDraw";
import { LiveDrawBanner } from "./LiveDrawBanner";
import { PoolStats } from "./PoolStats";
import { ShareBlink } from "./ShareBlink";
import { Badge, Card, Notice, Skeleton, Spinner } from "./ui";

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

function CircleBody({ created }: { created: boolean }) {
  const { data: pool, error } = usePool();
  const { session } = useSession();

  if (pool === null || (error && !pool)) {
    if (pool === null && created) {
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
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-4 h-5 w-80" />
        <Skeleton className="mt-8 h-40 w-full" />
      </Card>
    );
  }

  return (
    <>
      <CircleHeader pool={pool} />
      {created && (
        <Notice tone="success">
          Your circle is ready. Share the invite link so family and friends can join
          {pool.prizePot > BigInt(0) ? "." : ", and add a prize so the first draw has something to win."}
        </Notice>
      )}
      <LiveDrawBanner />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <PoolStats />
        <Card>
          <h2 className="text-lg font-semibold">Invite people</h2>
          <p className="mt-1 mb-4 text-sm text-muted">
            Everyone who saves here can withdraw anytime and gets a chance at the prize. Deposits are never used for prizes.
          </p>
          <ShareBlink poolId={pool.poolId} name={cleanName(pool.name) || null} />
        </Card>
      </div>

      <BlinkPreview poolId={pool.poolId} />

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

/** /c/<id>: one prize circle, with the same dashboard, live draw and draw list as the featured circle. */
export function CirclePage({ poolId, created }: { poolId: string; created: boolean }) {
  return (
    <CircleProvider poolId={BigInt(poolId)}>
      <div className="mx-auto flex max-w-5xl flex-col gap-4 px-4 py-6 sm:py-10">
        <CircleBody created={created} />
      </div>
    </CircleProvider>
  );
}
