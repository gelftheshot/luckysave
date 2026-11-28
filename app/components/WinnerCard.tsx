"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { blinkApiUrl, dialToUrl, shareOnWhatsAppUrl, shareOnXUrl } from "@/lib/actions/urls";
import { circlePath } from "@/lib/circles";
import { isMockMode } from "@/lib/config";
import { formatDateTime, formatUsd, shortAddress } from "@/lib/format";
import { useNowSecs } from "@/lib/hooks";
import { timeAgo, winHeadline, winPath, winShareText, winUrl, type Win } from "@/lib/winners";
import { cx } from "./ui";

const subscribeNever = () => () => {};
const pageOrigin = () => window.location.origin;
const serverOrigin = () => "";

/** This site's origin in the browser; "" while rendering on the server. */
function useOrigin(): string {
  return useSyncExternalStore(subscribeNever, pageOrigin, serverOrigin);
}

type Props = {
  win: Win;
  /** The signed-in saver won this draw. */
  mine?: boolean;
  /** "compact" for the winners wall; "full" for the draw page, with the link to copy and the circle invite spelled out. */
  variant?: "compact" | "full";
  className?: string;
};

/**
 * A shareable proof card for one win: "Won $X in <circle> · verified on
 * Solana", with buttons to copy the link, post it on X or send it on WhatsApp.
 * The link opens the draw's page, where anyone can re-run the draw in their
 * browser (the featured circle's draw pages also unfurl with a picture of the
 * win). It also links to the circle, to join it, and to its blink.
 */
export function WinnerCard({ win, mine = false, variant = "compact", className }: Props) {
  const origin = useOrigin();
  const now = useNowSecs();
  const link = origin ? winUrl(origin, win) : "";
  const text = winShareText(win);
  const blink = origin ? dialToUrl(blinkApiUrl(origin, win.poolId)) : "";
  const when = now ? timeAgo(win.drawnAt, now) : formatDateTime(win.drawnAt);
  const savers = `${win.savers} saver${win.savers === 1 ? "" : "s"}`;

  if (variant === "full") {
    return (
      <section className={cx("rounded-3xl border border-line bg-card p-5 shadow-sm sm:p-6", className)} aria-labelledby={`share-${win.address}`}>
        <h2 id={`share-${win.address}`} className="text-lg font-semibold">
          {mine ? "Share your win" : "Share this win"}
        </h2>
        <div className="mt-3 rounded-2xl border border-gold/20 bg-gold-soft px-4 py-3">
          <p className="font-semibold text-ink">{winHeadline(win)}</p>
          <p className="mt-1 text-sm text-gold">
            Draw #{win.round} · {formatDateTime(win.drawnAt)} · chosen from {savers}. Anyone can verify it on this page.
          </p>
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-2xl border border-line bg-paper py-1.5 pl-4 pr-1.5">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={link}>
            {link || " "}
          </span>
          <CopyButton value={link} className="bg-brand text-white hover:bg-brand-deep" />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <ShareLink href={link ? shareOnXUrl(link, text) : ""} label="Share on X">
            <XIcon />
            Share on X
          </ShareLink>
          <ShareLink href={link ? shareOnWhatsAppUrl(link, text) : ""} label="Share on WhatsApp">
            <ChatIcon />
            WhatsApp
          </ShareLink>
        </div>
        <p className="mt-4 text-sm text-muted">
          Invite people to save with you:{" "}
          <Link href={circlePath(win.poolId)} className="font-semibold text-brand hover:underline">
            join {win.circle}
          </Link>
          {blink && (
            <>
              {" "}
              or{" "}
              <a href={blink} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline-offset-2 hover:underline">
                open its Blink
              </a>{" "}
              (dial.to, a third-party Blink viewer)
            </>
          )}
          .
        </p>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Solana devnet: the prize is sponsor-funded test dollars, and deposits are never used for prizes.
          {isMockMode && " Demo mode: this is a sample draw, so the link only works in this browser tab."}
        </p>
      </section>
    );
  }

  return (
    <article
      className={cx(
        "flex h-full flex-col rounded-3xl border bg-card p-5 shadow-sm",
        mine ? "border-gold/40 ring-1 ring-gold/30" : "border-line",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-semibold text-muted">Draw #{win.round}</span>
        <time dateTime={new Date(win.drawnAt * 1000).toISOString()} title={formatDateTime(win.drawnAt)} className="text-muted">
          {when}
        </time>
      </div>
      <p className="num mt-2 text-4xl font-semibold text-gold">{formatUsd(win.prize)}</p>
      <p className="mt-1 text-sm leading-snug text-ink">
        won in{" "}
        <Link href={circlePath(win.poolId)} className="break-words font-semibold hover:underline">
          {win.circle}
        </Link>{" "}
        · verified on Solana
      </p>
      <p className="mt-1 text-xs text-muted">
        {mine ? <span className="font-semibold text-gold">You won this draw</span> : <>Winner {shortAddress(win.winner)}</>} · from {savers}
      </p>
      <div className="mt-auto pt-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            href={winPath(win)}
            className="inline-flex min-h-10 items-center gap-1 rounded-xl bg-brand px-3.5 text-sm font-semibold text-white transition-colors hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            Verify <span aria-hidden>→</span>
          </Link>
          <div className="flex items-center gap-1.5" role="group" aria-label={`Share draw #${win.round}`}>
            <CopyButton value={link} compact className="border border-line bg-white text-ink hover:border-ink/30" />
            <ShareLink href={link ? shareOnXUrl(link, text) : ""} label="Share on X" compact>
              <XIcon />
            </ShareLink>
            <ShareLink href={link ? shareOnWhatsAppUrl(link, text) : ""} label="Share on WhatsApp" compact>
              <ChatIcon />
            </ShareLink>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-1 border-t border-line pt-3 text-xs font-semibold">
          <Link href={circlePath(win.poolId)} className="min-w-0 truncate text-brand hover:underline">
            Join this circle →
          </Link>
          {blink && (
            <a
              href={blink}
              target="_blank"
              rel="noopener noreferrer"
              title="Opens the circle's Blink in dial.to, a third-party viewer"
              className="inline-flex items-center gap-1 text-muted hover:text-ink"
            >
              <BoltIcon />
              Blink
            </a>
          )}
        </div>
      </div>
    </article>
  );
}

/** Copies the link. `compact` shows only the icon (a check once copied), labelled for screen readers. */
function CopyButton({ value, compact, className }: { value: string; compact?: boolean; className?: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", value);
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      disabled={!value}
      aria-label={compact ? (copied ? "Link copied" : "Copy link") : undefined}
      title={compact ? "Copy link" : undefined}
      className={cx(
        "inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50",
        compact ? "min-w-10 px-3" : "px-3.5",
        className,
      )}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      {compact ? (
        <span className="sr-only" aria-live="polite">
          {copied ? "Link copied" : ""}
        </span>
      ) : (
        <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
      )}
    </button>
  );
}

function ShareLink({ href, label, compact, children }: { href: string; label: string; compact?: boolean; children: ReactNode }) {
  const disabled = href === "";
  return (
    <a
      href={disabled ? undefined : href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={compact ? label : undefined}
      title={compact ? label : undefined}
      aria-disabled={disabled}
      className={cx(
        "inline-flex min-h-10 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-line bg-white text-sm font-semibold text-ink transition-colors hover:border-ink/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        compact ? "min-w-10 px-3" : "min-h-11 rounded-2xl px-3",
        disabled && "pointer-events-none opacity-50",
      )}
    >
      {children}
    </a>
  );
}

function CopyIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" strokeLinecap="round" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0 text-brand" fill="none" stroke="currentColor" strokeWidth="2.5">
      <path d="M5 12.5 10 17.5 19 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="currentColor">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M20 11.5a8 8 0 0 1-11.6 7.1L4 20l1.4-4.2A8 8 0 1 1 20 11.5Z" strokeLinejoin="round" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="currentColor">
      <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" />
    </svg>
  );
}
