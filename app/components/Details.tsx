"use client";

import type { ReactNode } from "react";
import { describeInterval } from "@/lib/circles";
import { useAppConfig } from "@/lib/hooks";
import { IDL_IS_PLACEHOLDER, PROGRAM_ID, type PoolView } from "@/lib/program";
import type { Session } from "@/lib/session";
import { AddressLink } from "./ui";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2 sm:grid-cols-[180px_1fr] sm:gap-4">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

const KIND_LABEL: Record<Session["kind"], string> = {
  pollar: "Google, through Pollar (gasless)",
  phantom: "Phantom wallet",
  demo: "Demo account",
};

/** On-chain details, one click away from the plain-language UI. */
export function OnChainDetails({ session, pool }: { session: Session | null; pool: PoolView }) {
  const { data: appConfig } = useAppConfig();
  const appRelayer = appConfig?.relayer ?? null;
  const tag = (key: string) => (appRelayer && key === appRelayer ? " (LuckySave's server key)" : "");
  return (
    <details className="group rounded-3xl border border-line bg-card px-5 py-4 sm:px-6">
      <summary className="cursor-pointer list-none text-sm font-semibold text-muted marker:hidden group-open:text-ink">
        <span className="group-open:hidden">Show on-chain details</span>
        <span className="hidden group-open:inline">Hide on-chain details</span>
      </summary>
      <dl className="mt-3 divide-y divide-line">
        {session && <Row label="Signed in with">{KIND_LABEL[session.kind]}</Row>}
        {session?.address && (
          <Row label="Your Solana address">
            <AddressLink address={session.address} />
          </Row>
        )}
        <Row label="Circle number (pool_id)">
          <span className="break-all font-mono text-xs">{pool.poolId.toString()}</span>
        </Row>
        <Row label="Savings circle (PDA)">
          <AddressLink address={pool.address} />
        </Row>
        <Row label="Created by">
          <AddressLink address={pool.creator} />
          <span className="text-xs text-muted">{tag(pool.creator)}</span>
        </Row>
        <Row label="Admin (authority)">
          <AddressLink address={pool.authority} />
          <span className="text-xs text-muted">{tag(pool.authority)}</span>
        </Row>
        <Row label="Relayer (credits Google savers)">
          <AddressLink address={pool.relayer} />
          <span className="text-xs text-muted">{tag(pool.relayer)}</span>
        </Row>
        <Row label="Circle vault (USDC)">
          <AddressLink address={pool.vault} />
        </Row>
        <Row label="Dollar token (USDC mint)">
          <AddressLink address={pool.mint} />
        </Row>
        <Row label="Program">
          <AddressLink address={PROGRAM_ID.toBase58()} />
        </Row>
        <Row label="Draws">
          {pool.round} completed · {describeInterval(pool.drawIntervalSecs)}
        </Row>
        {IDL_IS_PLACEHOLDER && <Row label="Client IDL">Built from the spec (placeholder until the program build is synced)</Row>}
      </dl>
    </details>
  );
}
