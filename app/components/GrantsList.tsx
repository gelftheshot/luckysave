"use client";

import Link from "next/link";
import { isMockMode } from "@/lib/config";
import { grantPath } from "@/lib/fair";
import { deadlineText, grantsShort, grantTitle, stageBadge, summaryStage, type GrantSummary } from "@/lib/fairView";
import { formatDateTime, formatUsdShort } from "@/lib/format";
import { useNowSecs } from "@/lib/hooks";
import { useGrantList } from "./FairData";
import { Badge, Button, Card, Skeleton } from "./ui";

function GrantRow({ grant, now }: { grant: GrantSummary; now: number }) {
  const stage = now ? summaryStage(grant, now) : grant.stage;
  const badge = stageBadge(stage);
  const amount = BigInt(grant.amountPerWinner);
  const title = grantTitle(grant);
  return (
    <li>
      <Link
        href={grantPath(grant.address)}
        className="group flex flex-col gap-3 rounded-3xl border border-line bg-card p-4 shadow-sm transition-colors hover:border-ink/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand min-[400px]:p-5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={badge.tone}>{badge.label}</Badge>
          {amount === BigInt(0) && <Badge>Places, no money</Badge>}
        </div>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="break-words text-lg font-semibold group-hover:text-brand">{title}</h3>
            {grant.criteria && <p className="mt-1 line-clamp-2 text-sm text-muted">{grant.criteria}</p>}
          </div>
          <p className="num shrink-0 text-right text-xl font-semibold text-ink sm:text-2xl">{grantsShort({ amountPerWinner: amount, winnersWanted: grant.winnersWanted })}</p>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
          <div>
            <dt className="sr-only">Applicants</dt>
            <dd className="num">
              <b>{grant.applicants}</b> applicant{grant.applicants === 1 ? "" : "s"}
            </dd>
          </div>
          <div>
            <dt className="sr-only">Deadline</dt>
            <dd className="text-muted">{now ? deadlineText(grant.closesAt, stage, now) : formatDateTime(grant.closesAt)}</dd>
          </div>
          {amount > BigInt(0) && grant.winnersWanted > 0 && (
            <div className="col-span-2 sm:col-span-1 sm:text-right">
              <dt className="sr-only">In total</dt>
              <dd className="text-muted">
                {formatUsdShort(amount * BigInt(grant.winnersWanted))} in total
                {grant.paidCount > 0 && ` · ${grant.paidCount} paid`}
              </dd>
            </div>
          )}
        </dl>
      </Link>
    </li>
  );
}

/** Every grant draw that uses the app's test dollars: open ones first (soonest deadline), then the rest. */
export function GrantsList() {
  const { data, error, isLoading, mutate } = useGrantList();
  const now = useNowSecs();

  if (!data && (isLoading || !error)) {
    return (
      <ul className="flex flex-col gap-3" aria-busy="true" aria-label="Loading grant draws">
        {[0, 1, 2].map((i) => (
          <li key={i} className="rounded-3xl border border-line bg-card p-5">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="mt-3 h-6 w-56 max-w-full" />
            <Skeleton className="mt-3 h-4 w-40" />
          </li>
        ))}
      </ul>
    );
  }

  if (!data) {
    return (
      <Card>
        <p className="font-semibold">We couldn&apos;t load the grant draws right now.</p>
        <p className="mt-1 text-sm text-muted">The public devnet connection may be busy. Your data is not affected.</p>
        <Button variant="secondary" className="mt-4 min-h-11 px-4 text-sm" onClick={() => void mutate()}>
          Try again
        </Button>
      </Card>
    );
  }

  if (data.length === 0) {
    return (
      <Card className="bg-paper text-center">
        <p className="text-lg font-semibold">No grant draws yet</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted">
          Fair Grants is new on devnet. Post the first one below: it takes a Phantom wallet and a minute.
        </p>
        <a
          href="#post-grants"
          className="mt-4 inline-flex min-h-11 items-center justify-center rounded-2xl bg-brand px-5 font-semibold text-white hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          Post grants
        </a>
      </Card>
    );
  }

  return (
    <div>
      {isMockMode && <p className="mb-3 text-sm text-muted">Sample grant draws: nothing here touches the blockchain.</p>}
      <ul className="flex flex-col gap-3">
        {data.map((g) => (
          <GrantRow key={g.address} grant={g} now={now} />
        ))}
      </ul>
    </div>
  );
}
