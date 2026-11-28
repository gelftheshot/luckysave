"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import {
  blinkApiUrl,
  circleUrl,
  dialToUrl,
  shareMessage,
  shareOnWhatsAppUrl,
  shareOnXUrl,
  type PoolIdLike,
} from "@/lib/actions/urls";
import { isMockMode } from "@/lib/config";
import { cx } from "./ui";

const subscribeNever = () => () => {};
const pageOrigin = () => window.location.origin;
const serverOrigin = () => "";

type Props = {
  /** The circle's pool id (u64). */
  poolId: PoolIdLike;
  /** The circle's cleaned display name, for the share text (its number when missing). */
  name?: string | null;
  /** The link people share. Defaults to https://<site>/c/<id>, which actions.json maps to the join blink. */
  shareUrl?: string;
  /** Site origin for the links; defaults to the current page's. */
  origin?: string;
  className?: string;
};

/**
 * Share buttons for a circle's link: copy it (the main action), share to X or
 * WhatsApp, or open it in dial.to, a third-party blink viewer that may be
 * offline. The link is a Solana Action (blink) that any spec client renders;
 * <BlinkPreview> on the circle page is one.
 */
export function ShareBlink({ poolId, name, shareUrl, origin, className }: Props) {
  const browserOrigin = useSyncExternalStore(subscribeNever, pageOrigin, serverOrigin);
  const base = origin ?? browserOrigin;
  const [copied, setCopied] = useState(false);

  const link = shareUrl ?? (base ? circleUrl(base, poolId) : "");
  const text = shareMessage(poolId, name);
  const ready = link !== "" && base !== "";

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", link);
    }
  }

  return (
    <div className={cx("space-y-3", className)}>
      <div className="flex items-center gap-2 rounded-2xl border border-line bg-paper py-1.5 pl-4 pr-1.5">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={link}>
          {link || "\u00a0"}
        </span>
        <button
          type="button"
          onClick={copy}
          disabled={!link}
          className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-sm font-semibold text-white transition-colors hover:bg-brand-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:opacity-50"
        >
          <CopyIcon />
          <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <ShareButton href={ready ? shareOnXUrl(link, text) : ""}>
          <XIcon />
          Share on X
        </ShareButton>
        <ShareButton href={ready ? shareOnWhatsAppUrl(link, text) : ""}>
          <ChatIcon />
          WhatsApp
        </ShareButton>
      </div>

      <p className="text-xs leading-relaxed text-muted">
        The link is a Solana Action (a blink): a blink client shows it as a card where wallet users save on devnet. Anywhere
        else, WhatsApp included, it opens this page.{" "}
        {ready && (
          <a
            href={dialToUrl(blinkApiUrl(base, poolId))}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-ink underline-offset-2 hover:underline"
          >
            <BoltIcon />
            Open in dial.to
          </a>
        )}{" "}
        (a third-party blink viewer; it may be offline).
        {isMockMode && <span className="text-gold"> Demo mode: the blink previews, but saving through it is off.</span>}
      </p>
    </div>
  );
}

type ShareButtonProps = { href: string; className?: string; children: ReactNode };

function ShareButton({ href, className, children }: ShareButtonProps) {
  const disabled = href === "";
  return (
    <a
      href={disabled ? undefined : href}
      target="_blank"
      rel="noopener noreferrer"
      aria-disabled={disabled}
      className={cx(
        "inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        "border border-line bg-white text-ink hover:border-ink/30",
        disabled && "pointer-events-none opacity-50",
        className,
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

function BoltIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="currentColor">
      <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" />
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
      <path
        d="M20 11.5a8 8 0 0 1-11.6 7.1L4 20l1.4-4.2A8 8 0 1 1 20 11.5Z"
        strokeLinejoin="round"
      />
    </svg>
  );
}
