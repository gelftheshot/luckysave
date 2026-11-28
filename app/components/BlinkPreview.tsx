"use client";

import Image from "next/image";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { Transaction, type Connection } from "@solana/web3.js";
import { circleUrl, matchActionsRule, type ActionsRule } from "@/lib/actions/urls";
import { isMockMode } from "@/lib/config";
import { walletErrorMessage } from "@/lib/errors";
import { useSession } from "@/lib/session";
import { Badge, Button, Card, Notice, Skeleton, TxLink, cx } from "./ui";

// The parts of a Solana Actions response this card uses (spec: ActionGetResponse, ActionPostResponse).
type ActionParameter = { name: string; label?: string; required?: boolean; min?: number };
type LinkedAction = { type?: string; label: string; href: string; parameters?: ActionParameter[] };
type ActionCard = {
  type?: string;
  icon?: string;
  title?: string;
  description?: string;
  /** The button text a client shows when the Action has no linked actions. */
  label?: string;
  disabled?: boolean;
  error?: { message?: string };
  links?: { actions?: LinkedAction[] };
};
type ActionPost = {
  transaction?: string;
  message?: string;
  links?: { next?: { type?: string; action?: { title?: string; description?: string } } };
};

type Fetched = {
  card: ActionCard;
  /** The body exactly as served, indented for reading. */
  json: string;
  status: number;
  /** The Solana Actions headers of the response. */
  headers: { name: string; value: string }[];
};

type Outcome = { ok: boolean; message: string; signature?: string };

/** Response headers the Actions spec asks for, shown in the inspector. */
const SPEC_HEADERS = ["x-action-version", "x-blockchain-ids", "access-control-allow-origin", "content-type"];

async function fetchCard(url: string): Promise<Fetched> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const body = (await res.json().catch(() => null)) as (ActionCard & { message?: string }) | null;
  if (!res.ok || !body || typeof body !== "object") throw new Error(body?.message ?? `The Action answered ${res.status}.`);
  return {
    card: body,
    json: JSON.stringify(body, null, 2),
    status: res.status,
    headers: SPEC_HEADERS.flatMap((name) => {
      const value = res.headers.get(name);
      return value ? [{ name, value }] : [];
    }),
  };
}

async function fetchRules(url: string): Promise<ActionsRule[]> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`actions.json answered ${res.status}.`);
  const body = (await res.json()) as { rules?: ActionsRule[] };
  return Array.isArray(body.rules) ? body.rules : [];
}

const subscribeNever = () => () => {};
const pageOrigin = () => window.location.origin;
const serverOrigin = () => "";

/** The icon's path when it is on this site (next/image serves it), else null. */
function localIcon(icon: string | undefined, origin: string): string | null {
  if (!icon || !origin) return null;
  try {
    const url = new URL(icon, origin);
    return url.origin === origin ? url.pathname : null;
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
 * This circle's Blink, drawn the way a blink client draws it, from the same
 * Solana Action (GET /api/actions/join) and run the same way: a button POSTs
 * the wallet's address, and the wallet signs the `deposit` transaction that
 * comes back. "Inspect Action JSON" shows the raw response and the
 * actions.json rule that turns the circle's link into this Action, so anyone
 * can check the card against the API without a wallet or a third-party viewer.
 */
export function BlinkPreview({ poolId }: { poolId: bigint }) {
  const api = `/api/actions/join?pool=${poolId}`;
  const { data, error, isLoading, isValidating, mutate: reload } = useSWR(["blink-card", api], () => fetchCard(api), {
    refreshInterval: 30_000,
  });
  const origin = useSyncExternalStore(subscribeNever, pageOrigin, serverOrigin);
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
        message:
          "In a wallet that supports Blinks, this button asks you to approve a devnet deposit. To try it here, sign in with Phantom on devnet. With Google sign-in, save under “Your savings in this circle” below.",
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

  const card = data?.card;
  const link = origin ? circleUrl(origin, poolId) : `/c/${poolId}`;

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">This circle as a Blink</h2>
        <Badge tone="brand">Drawn from our own API</Badge>
      </div>
      <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
        A <span className="font-semibold text-ink">Solana Action</span> is a web link that answers with a small card in
        JSON; a <span className="font-semibold text-ink">Blink</span> is that card drawn with buttons that ask your wallet
        to approve a transaction. This is the card for this circle&apos;s invite link.
      </p>

      <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] md:items-start">
        <div className="min-w-0">
          <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm" aria-busy={isLoading && !card}>
            {isLoading && !card && (
              <div role="status" aria-label="Loading the Blink">
                <Skeleton className="block aspect-square w-full rounded-none" />
                <div className="p-4">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="mt-3 h-5 w-56 max-w-full" />
                  <Skeleton className="mt-3 h-16 w-full" />
                  <Skeleton className="mt-3 h-11 w-full" />
                </div>
              </div>
            )}
            {error && !card && (
              <div className="p-4 text-sm" role="alert">
                <p className="font-semibold">We couldn&apos;t load this circle&apos;s Action.</p>
                <p className="mt-1 text-muted">{(error as Error).message}</p>
                <Button variant="secondary" className="mt-3 min-h-11 px-4 text-sm" busy={isValidating} onClick={() => void reload()}>
                  Try again
                </Button>
              </div>
            )}
            {card && (
              <BlinkCard
                card={card}
                origin={origin}
                amount={amount}
                onAmount={setAmount}
                busy={busy}
                onPress={(action) => void press(action)}
              />
            )}
          </div>
          {outcome && (
            <div className="mt-3">
              <Notice tone={outcome.ok ? "success" : "error"}>
                {outcome.message} {outcome.ok && <TxLink signature={outcome.signature} />}
              </Notice>
            </div>
          )}
        </div>

        <div className="min-w-0">
          <ol className="space-y-2.5 text-sm">
            <Step n={1}>
              You share the circle&apos;s link: <code className="break-all font-mono text-xs text-ink">{link.replace(/^https?:\/\//, "")}</code>
            </Step>
            <Step n={2}>
              The site&apos;s <code className="font-mono text-xs text-ink">/actions.json</code> tells apps that this link is an
              Action at <code className="break-all font-mono text-xs text-ink">{api}</code>.
            </Step>
            <Step n={3}>
              An app that supports Blinks reads that Action and draws this card. A button sends your wallet address and gets
              back a deposit transaction that only your wallet can approve.
            </Step>
          </ol>
          {isMockMode && (
            <p className="mt-3 text-xs text-gold">Demo mode: the card shows sample data and saving through it is off.</p>
          )}
          <Inspector fetched={data} api={api} link={link} />
        </div>
      </div>
    </Card>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-deep">
        {n}
      </span>
      <span className="min-w-0 leading-relaxed text-muted">{children}</span>
    </li>
  );
}

type BlinkCardProps = {
  card: ActionCard;
  origin: string;
  amount: string;
  onAmount: (value: string) => void;
  busy: string | null;
  onPress: (action: LinkedAction) => void;
};

/** The card itself, laid out like a blink client: picture, site, title, description, then the buttons. */
function BlinkCard({ card, origin, amount, onAmount, busy, onPress }: BlinkCardProps) {
  const icon = localIcon(card.icon, origin);
  const actions = card.links?.actions ?? [];
  const buttons = actions.filter((a) => !a.parameters?.length);
  const inputs = actions.filter((a) => a.parameters?.length);
  const host = origin ? new URL(origin).host : "";
  const off = card.disabled === true || busy !== null;

  return (
    <article aria-label={card.title ? `Blink: ${card.title}` : "Blink"}>
      {icon ? (
        <Image
          src={icon}
          alt=""
          width={1024}
          height={1024}
          sizes="(min-width: 768px) 20rem, 100vw"
          className="aspect-square w-full border-b border-line object-cover"
        />
      ) : (
        <div className="aspect-square w-full border-b border-line bg-paper" />
      )}
      <div className="p-4">
        {host && (
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <LinkIcon />
            <span className="truncate">{host}</span>
          </p>
        )}
        <h3 className="mt-2 break-words font-semibold leading-snug">{card.title}</h3>
        <p className="mt-1 break-words text-xs leading-relaxed text-muted">{card.description}</p>
        {card.error?.message && (
          <p className="mt-3 rounded-xl border border-gold/20 bg-gold-soft px-3 py-2 text-xs font-medium text-gold">{card.error.message}</p>
        )}

        <div role="group" aria-label={card.label ?? "Actions"} className="mt-4 flex flex-col gap-2">
          {actions.length === 0 && (
            <Button className="min-h-11 text-sm" disabled>
              {card.label ?? "Run"}
            </Button>
          )}
          {buttons.length > 0 && (
            <div className={cx("grid gap-2", buttons.length > 1 && "grid-cols-2")}>
              {buttons.map((action) => (
                <Button
                  key={action.href}
                  className="min-h-11 px-3 text-sm"
                  busy={busy === action.label}
                  disabled={off}
                  onClick={() => onPress(action)}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          )}
          {inputs.map((action) => {
            const param = action.parameters![0];
            const id = `blink-${param.name}`;
            return (
              <form
                key={action.href}
                className="flex items-center gap-1 rounded-2xl border border-line bg-white p-1 focus-within:border-brand"
                onSubmit={(e) => {
                  e.preventDefault();
                  onPress(action);
                }}
              >
                <label htmlFor={id} className="sr-only">
                  {param.label ?? "Amount in USDC"}
                </label>
                <input
                  id={id}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={param.label ?? "Amount"}
                  value={amount}
                  onChange={(e) => onAmount(e.target.value)}
                  className="min-h-10 min-w-0 flex-1 rounded-xl bg-transparent px-3 text-sm outline-none placeholder:text-muted"
                />
                <Button type="submit" variant="secondary" className="min-h-10 shrink-0 rounded-xl px-4 text-sm" busy={busy === action.label} disabled={off}>
                  {action.label}
                </Button>
              </form>
            );
          })}
        </div>
      </div>
    </article>
  );
}

/** "Inspect Action JSON": the raw GET response, its spec headers, and the actions.json rule for the circle's link. */
function Inspector({ fetched, api, link }: { fetched: Fetched | undefined; api: string; link: string }) {
  const [open, setOpen] = useState(false);
  const { data: rules, error } = useSWR(open ? "actions-json" : null, () => fetchRules("/actions.json"));
  const [copied, setCopied] = useState(false);
  const match = rules && /^https?:/.test(link) ? matchActionsRule(link, rules) : null;
  const card = fetched?.card;

  async function copy() {
    if (!fetched) return;
    try {
      await navigator.clipboard.writeText(fetched.json);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <details className="group mt-4 rounded-2xl border border-line bg-paper" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-2">
          <CodeIcon />
          Inspect Action JSON
        </span>
        <span aria-hidden className="text-muted transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="space-y-4 border-t border-line px-4 pb-4 pt-3 text-sm">
        <p className="text-xs leading-relaxed text-muted">
          The exact response any Solana Actions client gets, fetched just now by your browser. The card above is drawn from
          it, field by field.
        </p>

        <section aria-label="Action response">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono text-xs">
              <span className="font-semibold text-brand">GET</span> <span className="break-all">{api}</span>
              {fetched && <span className="text-muted"> → {fetched.status}</span>}
            </p>
            <div className="flex items-center gap-3 text-xs font-semibold">
              <button
                type="button"
                onClick={() => void copy()}
                disabled={!fetched}
                className="inline-flex min-h-9 items-center rounded-lg text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50"
              >
                <span aria-live="polite">{copied ? "Copied" : "Copy JSON"}</span>
              </button>
              <a
                href={api}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center rounded-lg text-brand underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              >
                Open raw ↗
              </a>
            </div>
          </div>
          {fetched && fetched.headers.length > 0 && (
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 font-mono text-[11px]">
              {fetched.headers.map((h) => (
                <div key={h.name} className="contents">
                  <dt className="text-muted">{h.name}</dt>
                  <dd className="break-all text-ink">{h.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {fetched ? (
            <pre
              tabIndex={0}
              aria-label="Action JSON"
              className="mt-2 max-h-80 overflow-auto rounded-xl bg-ink p-3 font-mono text-[11px] leading-relaxed text-paper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              {fetched.json}
            </pre>
          ) : (
            <Skeleton className="mt-2 block h-40 w-full" />
          )}
        </section>

        {card && (
          <section aria-label="Which field draws what">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Field by field</h3>
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
              <Field name="icon">the picture</Field>
              <Field name="title">the bold line</Field>
              <Field name="description">the text under it, with live numbers from Solana devnet</Field>
              <Field name="label">
                &ldquo;{card.label ?? "none"}&rdquo;, the button an app shows when an Action has no buttons of its own
              </Field>
              <Field name="links.actions">
                {card.links?.actions?.length ?? 0} buttons, each sending your wallet address to its <code className="font-mono">href</code>
              </Field>
              <Field name="parameters">the amount box, which fills in <code className="font-mono">{"{amount}"}</code></Field>
            </dl>
          </section>
        )}

        <section aria-label="actions.json rule">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">The actions.json rule</h3>
          {error ? (
            <p className="mt-1 text-xs text-muted">We couldn&apos;t load /actions.json: {(error as Error).message}</p>
          ) : !rules ? (
            <Skeleton className="mt-2 block h-12 w-full" />
          ) : match ? (
            <div className="mt-2 space-y-1.5 text-xs">
              <p className="break-all rounded-xl border border-line bg-white px-3 py-2 font-mono text-[11px]">
                {`{ "pathPattern": "${match.rule.pathPattern}", "apiPath": "${match.rule.apiPath}" }`}
              </p>
              <p className="leading-relaxed text-muted">
                So <code className="break-all font-mono text-ink">{new URL(link).pathname}</code> on this site is the Action at{" "}
                <code className="break-all font-mono text-ink">{new URL(match.apiUrl).pathname + new URL(match.apiUrl).search}</code>.
                Served at{" "}
                <a href="/actions.json" target="_blank" rel="noopener noreferrer" className="font-semibold text-brand underline-offset-2 hover:underline">
                  /actions.json
                </a>{" "}
                for any app to read.
              </p>
            </div>
          ) : (
            <p className="mt-1 text-xs text-muted">No rule in /actions.json matches this circle&apos;s link.</p>
          )}
        </section>
      </div>
    </details>
  );
}

function Field({ name, children }: { name: string; children: ReactNode }) {
  return (
    <>
      <dt className="font-mono text-ink">{name}</dt>
      <dd className="text-muted">{children}</dd>
    </>
  );
}

function LinkIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" strokeLinecap="round" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" strokeLinecap="round" />
    </svg>
  );
}

function CodeIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0 text-brand" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="m8 8-4 4 4 4M16 8l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
