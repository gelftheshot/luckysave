import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { isMockMode } from "@/lib/config";
import { explorerAddress, explorerTx } from "@/lib/format";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * A rounded panel. A `bg-*` class in `className` replaces the white background, a `p-*` class
 * replaces the padding (which is tighter on the narrowest phones), and `flush` drops it.
 */
export function Card({ children, className, flush }: { children: ReactNode; className?: string; flush?: boolean }) {
  const customBg = /(^|\s)bg-/.test(className ?? "");
  const customPadding = /(^|\s)p-/.test(className ?? "");
  return (
    <section
      className={cx(
        "min-w-0 rounded-3xl border border-line shadow-sm",
        !customBg && "bg-card",
        !flush && !customPadding && "p-4 min-[400px]:p-5 sm:p-6",
        className,
      )}
    >
      {children}
    </section>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "gold";
  busy?: boolean;
  block?: boolean;
};

const VARIANTS: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary: "bg-brand text-white hover:bg-brand-deep disabled:bg-brand/50",
  secondary: "border border-line bg-white text-ink hover:border-ink/30 disabled:text-muted",
  ghost: "text-brand hover:bg-brand-soft disabled:text-muted",
  gold: "bg-gold-bright text-ink hover:brightness-95 disabled:opacity-60",
};

export function Button({ variant = "primary", busy, block, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={cx(
        "inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-5 text-base font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed",
        VARIANTS[variant],
        block && "w-full",
        className,
      )}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cx("inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent", className)}
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span className={cx("inline-block animate-pulse rounded-lg bg-line/70", className)} />;
}

/** A short message. `pending` is money on its way that isn't done yet: neither a success nor an error. */
export function Notice({ tone, children }: { tone: "success" | "error" | "info" | "pending"; children: ReactNode }) {
  const styles = {
    success: "border-brand/20 bg-brand-soft text-brand-deep",
    error: "border-danger/20 bg-danger-soft text-danger",
    info: "border-line bg-paper text-ink",
    pending: "border-gold/25 bg-gold-soft text-ink",
  }[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={cx("animate-rise rounded-2xl border px-4 py-3 text-sm", styles)}>
      {children}
    </div>
  );
}

export function Label({ children }: { children: ReactNode }) {
  return <p className="text-sm font-medium text-muted">{children}</p>;
}

/** Link to the transaction on Solana Explorer (hidden in demo mode, where nothing is on chain). */
export function TxLink({ signature, children }: { signature?: string | null; children?: ReactNode }) {
  if (!signature || isMockMode) return null;
  return (
    <a href={explorerTx(signature)} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
      {children ?? "View on Solana Explorer"}
    </a>
  );
}

export function AddressLink({ address, children }: { address: string; children?: ReactNode }) {
  if (isMockMode) return <span className="break-all font-mono text-xs">{children ?? address}</span>;
  return (
    <a
      href={explorerAddress(address)}
      target="_blank"
      rel="noreferrer"
      className="break-all font-mono text-xs underline decoration-line underline-offset-2 hover:decoration-ink"
    >
      {children ?? address}
    </a>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-semibold text-brand underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "brand" | "gold"; children: ReactNode }) {
  const styles = {
    neutral: "border-line bg-paper text-ink",
    brand: "border-brand/20 bg-brand-soft text-brand-deep",
    gold: "border-gold/20 bg-gold-soft text-gold",
  }[tone];
  return (
    <span className={cx("inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold", styles)}>
      {children}
    </span>
  );
}
