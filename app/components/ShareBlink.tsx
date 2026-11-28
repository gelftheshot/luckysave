"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { circleUrl, shareOnWhatsAppUrl, shareOnXUrl, type PoolIdLike } from "@/lib/actions/urls";
import { inviteText } from "@/lib/guidance";
import { Button, cx } from "./ui";

const subscribeNever = () => () => {};
const pageOrigin = () => window.location.origin;
const serverOrigin = () => "";
/** Phones and some desktop browsers have a share sheet (Web Share API); the server never does. */
const browserCanShare = () => typeof navigator.share === "function";
const serverCanShare = () => false;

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
 * Share a circle's invite link: copy it (the main action), hand it to the
 * phone's share sheet, or share it to X or WhatsApp. No third party is
 * involved: the link opens the circle page, which unfurls with a picture of
 * the circle (app/c/[poolId]/opengraph-image.tsx). The same link is a Solana
 * Action; <BlinkPreview> on the circle page draws its card from our own API.
 */
export function ShareBlink({ poolId, name, shareUrl, origin, className }: Props) {
  const browserOrigin = useSyncExternalStore(subscribeNever, pageOrigin, serverOrigin);
  const canShare = useSyncExternalStore(subscribeNever, browserCanShare, serverCanShare);
  const base = origin ?? browserOrigin;
  const [copied, setCopied] = useState(false);

  const link = shareUrl ?? (base ? circleUrl(base, poolId) : "");
  const text = inviteText(poolId, name);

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

  async function share() {
    if (!link) return;
    try {
      await navigator.share({ title: name ? `Join ${name} on LuckySave` : "Join my LuckySave circle", text, url: link });
    } catch (err) {
      // AbortError: the share sheet was closed. Anything else: copying still gets the link out.
      if ((err as { name?: string } | null)?.name !== "AbortError") void copy();
    }
  }

  return (
    <div className={cx("space-y-3", className)}>
      <p className="truncate rounded-2xl border border-line bg-paper px-4 py-2.5 font-mono text-xs text-muted" title={link}>
        {link || " "}
      </p>

      <div className="flex gap-2">
        <Button className="min-w-0 flex-1 px-4" onClick={() => void copy()} disabled={!link}>
          <CopyIcon />
          <span aria-live="polite">{copied ? "Link copied" : "Copy invite link"}</span>
        </Button>
        {canShare && (
          <Button variant="secondary" className="shrink-0 px-4" onClick={() => void share()} disabled={!link} title="Share with another app">
            <ShareIcon />
            {/* Icon only on the narrowest phones, so both buttons fit on one line. */}
            <span className="sr-only min-[400px]:not-sr-only">Share…</span>
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <ShareButton href={link ? shareOnXUrl(link, text) : ""}>
          <XIcon />
          Share on X
        </ShareButton>
        <ShareButton href={link ? shareOnWhatsAppUrl(link, text) : ""}>
          <ChatIcon />
          WhatsApp
        </ShareButton>
      </div>

      <p className="text-xs leading-relaxed text-muted">
        The link opens this circle&apos;s page, and chats and X show it with a picture of the prize pot. It&apos;s also a
        Solana Action, so apps that support Blinks can turn it into a card with Save buttons.{" "}
        <a href="#blink" className="font-semibold text-ink underline-offset-2 hover:underline">
          See the card
        </a>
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

function ShareIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 15V4m0 0L8 8m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8 11H6a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1h-2" strokeLinecap="round" />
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
