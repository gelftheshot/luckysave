"use client";

import type { ReactNode } from "react";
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
export function OnChainDetails({ session, pool }: { session: Session; pool: PoolView }) {
  return (
    <details className="group rounded-3xl border border-line bg-card px-5 py-4 sm:px-6">
      <summary className="cursor-pointer list-none text-sm font-semibold text-muted marker:hidden group-open:text-ink">
        <span className="group-open:hidden">Show on-chain details</span>
        <span className="hidden group-open:inline">Hide on-chain details</span>
      </summary>
      <dl className="mt-3 divide-y divide-line">
        <Row label="Signed in with">{KIND_LABEL[session.kind]}</Row>
        {session.address && (
          <Row label="Your Solana address">
            <AddressLink address={session.address} />
          </Row>
        )}
        <Row label="Savings pool (PDA)">
          <AddressLink address={pool.address} />
        </Row>
        <Row label="Pool vault (USDC)">
          <AddressLink address={pool.vault} />
        </Row>
        <Row label="Dollar token (USDC mint)">
          <AddressLink address={pool.mint} />
        </Row>
        <Row label="Program">
          <AddressLink address={PROGRAM_ID.toBase58()} />
        </Row>
        <Row label="Draws completed">{pool.round}</Row>
        {IDL_IS_PLACEHOLDER && <Row label="Client IDL">Built from the spec (placeholder until the program build is synced)</Row>}
      </dl>
    </details>
  );
}
