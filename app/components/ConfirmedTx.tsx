import { isMockMode } from "@/lib/config";
import { explorerTx, shortAddress } from "@/lib/format";
import { cx } from "./ui";

/**
 * A transaction's short signature and a green "Confirmed" badge, linking to
 * it on Solana Explorer (devnet). Only for transactions read back from the
 * chain at "confirmed" commitment without an error. Hidden in demo mode,
 * where nothing is on chain.
 */
export function ConfirmedTx({ signature, className }: { signature: string; className?: string }) {
  if (isMockMode || !signature) return null;
  return (
    <a
      href={explorerTx(signature)}
      target="_blank"
      rel="noreferrer"
      title="View this transaction on Solana Explorer (devnet)"
      className={cx(
        "group inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-full align-middle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        className,
      )}
    >
      <span className="font-mono text-xs text-muted underline decoration-line underline-offset-2 group-hover:text-ink group-hover:decoration-ink">
        {shortAddress(signature, 4)}
      </span>
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-brand/20 bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand-deep">
        <svg aria-hidden viewBox="0 0 12 12" className="size-3">
          <path d="M2.5 6.5l2.2 2.2 4.8-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        Confirmed
      </span>
      <span className="sr-only">: view the transaction on Solana Explorer (opens in a new tab)</span>
    </a>
  );
}
