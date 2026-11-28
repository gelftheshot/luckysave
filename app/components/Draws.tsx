"use client";

import Link from "next/link";
import { useCircle } from "@/lib/circle-context";
import { formatDate, formatUsd, formatUsdShort, shortAddress } from "@/lib/format";
import { useDraw, useDraws, useDrawSignature, usePool } from "@/lib/hooks";
import { POOL_ADDRESS } from "@/lib/program";
import { useSession } from "@/lib/session";
import { bytesToHex } from "@/lib/verifyDraw";
import { winFromDraw } from "@/lib/winners";
import { PoolUnavailable } from "./PoolStats";
import { VerifyPanel } from "./VerifyPanel";
import { AddressLink, Card, Label, Skeleton, TxLink } from "./ui";
import { WinnerCard } from "./WinnerCard";

export function DrawsList() {
  const { data: pool, error: poolError } = usePool();
  const { data: draws, error, mutate } = useDraws(pool?.round);
  const { session } = useSession();
  const { paths } = useCircle();

  if (pool === null || (poolError && !pool)) return <PoolUnavailable error={poolError} />;

  return (
    <Card flush>
      {!draws && !error && (
        <div className="space-y-3 p-5">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      )}
      {error && !draws && (
        <p className="p-5 text-sm text-muted">
          We couldn&apos;t load past draws right now.{" "}
          <button type="button" onClick={() => void mutate()} className="font-semibold text-brand hover:underline">
            Try again
          </button>
        </p>
      )}
      {draws && draws.length === 0 && (
        <div className="p-5">
          <p className="font-semibold">No draws yet; the first draw is coming.</p>
          <p className="mt-1 text-sm text-muted">
            Each completed draw appears here with its winner, and you can verify it in your browser.
          </p>
        </div>
      )}
      {draws && draws.length > 0 && (
        <ul className="divide-y divide-line">
          {draws.map((d) => (
            <li key={d.round}>
              <Link href={paths.draw(d.round)} className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-paper sm:px-6">
                <div className="min-w-0">
                  <p className="font-semibold">
                    Draw #{d.round}
                    {session?.address === d.winner && <span className="ml-2 rounded-full bg-gold-soft px-2 py-0.5 text-xs text-gold">You won</span>}
                  </p>
                  <p className="text-sm text-muted">
                    {formatDate(d.drawnAt)} · won by {shortAddress(d.winner)} · {d.savers.length} saver{d.savers.length === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="num text-lg font-semibold text-gold">{formatUsd(d.prize)}</p>
                  <p className="text-xs font-semibold text-brand">Verify →</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function DrawDetail({ round }: { round: number }) {
  const { data: draw, error, isLoading } = useDraw(round);
  const { data: signature } = useDrawSignature(round);
  const { data: pool } = usePool();
  const { paths, poolId } = useCircle();
  const { session } = useSession();

  if (isLoading) {
    return (
      <Card>
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-14 w-56" />
      </Card>
    );
  }
  if (error && !draw) return <PoolUnavailable error={error} />;
  if (!draw) {
    return (
      <Card>
        <p className="font-semibold">Draw #{round} hasn&apos;t happened yet.</p>
        <Link href={paths.draws} className="mt-2 inline-block font-semibold text-brand hover:underline">
          See all past draws
        </Link>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="bg-gold-soft">
        <Label>Draw #{draw.round} · {formatDate(draw.drawnAt)}</Label>
        <p className="num mt-1 text-5xl font-semibold text-gold">{formatUsd(draw.prize)}</p>
        <p className="mt-2 text-sm text-gold/90">
          added to the savings of {shortAddress(draw.winner, 6)}, chosen from {draw.savers.length} saver{draw.savers.length === 1 ? "" : "s"}. Money held since the
          previous draw counted: {formatUsdShort(draw.snapshotTotal)} in total.
        </p>
        <p className="mt-2 text-sm text-gold/90">
          The randomness came from two blocks made after the savings were frozen: block{" "}
          <span className="num">{draw.hashSlotA.toString()}</span> and block <span className="num">{draw.hashSlotB.toString()}</span>.
        </p>
        <div className="mt-4 text-sm">
          <TxLink signature={signature}>View the draw transaction on Solana Explorer</TxLink>
        </div>
      </Card>
      <VerifyPanel draw={draw} />
      <WinnerCard
        variant="full"
        win={winFromDraw(draw, { address: draw.pool, poolId, name: pool?.name ?? "" }, POOL_ADDRESS.toBase58())}
        mine={session?.address === draw.winner}
      />
      <details className="rounded-3xl border border-line bg-card px-5 py-4 text-sm sm:px-6">
        <summary className="cursor-pointer font-semibold text-muted">On-chain record</summary>
        <dl className="mt-3 space-y-2">
          <div>
            <dt className="text-xs text-muted">Draw record account</dt>
            <dd>
              <AddressLink address={draw.address} />
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Winner</dt>
            <dd>
              <AddressLink address={draw.winner} />
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Target slot (set when the savings were frozen)</dt>
            <dd className="num font-mono text-xs">{draw.targetSlot.toString()}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Block A: slot {draw.hashSlotA.toString()}, hash</dt>
            <dd className="break-all font-mono text-xs">{bytesToHex(draw.slotHashA)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Block B: slot {draw.hashSlotB.toString()}, hash</dt>
            <dd className="break-all font-mono text-xs">{bytesToHex(draw.slotHashB)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Random value stored on chain</dt>
            <dd className="break-all font-mono text-xs">{bytesToHex(draw.random)}</dd>
          </div>
        </dl>
      </details>
    </div>
  );
}
