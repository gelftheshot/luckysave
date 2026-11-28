"use client";

import Image from "next/image";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { Transaction, type Connection } from "@solana/web3.js";
import { isMockMode } from "@/lib/config";
import { walletErrorMessage } from "@/lib/errors";
import { useSession } from "@/lib/session";
import { Button, Card, Notice, Skeleton, TxLink } from "./ui";

// The parts of a Solana Actions response this preview uses (spec: ActionGetResponse, ActionPostResponse).
type ActionParameter = { name: string; label?: string; required?: boolean; min?: number };
type LinkedAction = { label: string; href: string; parameters?: ActionParameter[] };
type ActionCard = {
  icon?: string;
  title?: string;
  description?: string;
  disabled?: boolean;
  error?: { message?: string };
  links?: { actions?: LinkedAction[] };
};
type ActionPost = {
  transaction?: string;
  message?: string;
  links?: { next?: { type?: string; action?: { title?: string; description?: string } } };
};

type Outcome = { ok: boolean; message: string; signature?: string };

async function fetchCard(url: string): Promise<ActionCard> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const body = (await res.json().catch(() => ({}))) as ActionCard & { message?: string };
  if (!res.ok) throw new Error(body.message ?? `The blink answered ${res.status}.`);
  return body;
}

/** The icon's path when it is on this site (next/image serves it), else null. */
function localIcon(icon: string | undefined): string | null {
  if (!icon) return null;
  try {
    const url = new URL(icon, window.location.origin);
    return url.origin === window.location.origin ? url.pathname : null;
  } catch {
    return null;
  }
}

async function waitForConfirmation(connection: Connection, signature: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const status = value[0];
    if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new Error("The network took too long to confirm. Check your wallet's activity.");
}

/**
 * What a blink client shows for this circle's link, built from the same
 * Solana Action (GET /api/actions/join) and run the same way: a button POSTs
 * the wallet's address, and the wallet signs the `deposit` transaction that
 * comes back. Proves the Action end to end without a third-party viewer.
 */
export function BlinkPreview({ poolId }: { poolId: bigint }) {
  const api = `/api/actions/join?pool=${poolId}`;
  const { data: card, error, isLoading, isValidating, mutate: reload } = useSWR(["blink-card", api], () => fetchCard(api), {
    refreshInterval: 30_000,
  });
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const { session } = useSession();
  const { mutate } = useSWRConfig();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const canSign = isMockMode || (session?.kind === "phantom" && publicKey !== null);

  async function press(action: LinkedAction) {
    setOutcome(null);
    let href = action.href;
    if (action.parameters?.length) {
      const value = amount.trim();
      if (!value) {
        setOutcome({ ok: false, message: "Enter how many USDC to save." });
        return;
      }
      href = href.replace(/\{amount\}/g, encodeURIComponent(value));
    }
    if (!canSign) {
      setOutcome({
        ok: false,
        message: "Connect Phantom (on devnet) to save through the blink. Google sign-in saves from the dashboard above instead.",
      });
      return;
    }
    setBusy(action.label);
    try {
      const res = await fetch(href, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ account: publicKey?.toBase58() ?? session?.address ?? "" }),
      });
      const body = (await res.json().catch(() => ({}))) as ActionPost;
      if (!res.ok || !body.transaction || !publicKey) {
        setOutcome({ ok: false, message: body.message ?? "The blink couldn't prepare a transaction." });
        return;
      }
      const tx = Transaction.from(Uint8Array.from(atob(body.transaction), (c) => c.charCodeAt(0)));
      const signature = await sendTransaction(tx, connection, { preflightCommitment: "confirmed" });
      await waitForConfirmation(connection, signature);
      const next = body.links?.next?.action;
      setOutcome({ ok: true, message: next?.title ? `${next.title}. ${next.description ?? ""}` : (body.message ?? "Saved."), signature });
      void mutate(() => true);
    } catch (err) {
      setOutcome({ ok: false, message: walletErrorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  const icon = localIcon(card?.icon);
  const actions = card?.links?.actions ?? [];

  return (
    <Card>
      <h2 className="text-lg font-semibold">Preview the blink</h2>
      <p className="mt-1 text-sm text-muted">
        What a wallet&apos;s blink client shows for this circle&apos;s invite link, built from the same Solana Action. Press a
        button to save with Phantom on devnet, exactly as from the blink.
      </p>

      <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-paper">
        {isLoading && !card && (
          <div className="p-4">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="mt-3 h-12 w-full" />
          </div>
        )}
        {error && !card && (
          <div className="p-4 text-sm">
            <p className="text-muted">{(error as Error).message}</p>
            <Button variant="secondary" className="mt-3 min-h-11 px-4 text-sm" busy={isValidating} onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        )}
        {card && (
          <div className="flex flex-col gap-4 p-4 sm:flex-row">
            {icon && (
              <Image src={icon} alt="" width={112} height={112} className="size-28 shrink-0 rounded-xl" />
            )}
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold">{card.title}</p>
              <p className="mt-1 break-words text-xs leading-relaxed text-muted">{card.description}</p>
              {card.error?.message && <p className="mt-2 text-xs font-medium text-gold">{card.error.message}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {actions.map((action) =>
                  action.parameters?.length ? (
                    <div key={action.href} className="flex min-w-0 flex-wrap items-center gap-2">
                      <input
                        aria-label={action.parameters[0].label ?? "Amount in USDC"}
                        inputMode="decimal"
                        placeholder={action.parameters[0].label ?? "Amount"}
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        className="min-h-11 w-40 min-w-0 rounded-xl border border-line bg-white px-3 text-sm outline-none focus:border-brand"
                      />
                      <Button
                        variant="secondary"
                        className="min-h-11 px-4 text-sm"
                        busy={busy === action.label}
                        disabled={card.disabled || busy !== null}
                        onClick={() => void press(action)}
                      >
                        {action.label}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      key={action.href}
                      className="min-h-11 px-4 text-sm"
                      busy={busy === action.label}
                      disabled={card.disabled || busy !== null}
                      onClick={() => void press(action)}
                    >
                      {action.label}
                    </Button>
                  ),
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {outcome && (
        <div className="mt-3">
          <Notice tone={outcome.ok ? "success" : "error"}>
            {outcome.message} {outcome.ok && <TxLink signature={outcome.signature} />}
          </Notice>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        The Action API is <code className="break-all font-mono">{api}</code>; any Solana Actions client can render it.
      </p>
    </Card>
  );
}
