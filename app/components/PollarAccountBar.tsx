"use client";

/**
 * Shortcuts into the Pollar SDK's own windows for a Google (Pollar) saver:
 * the wallet's balances, receiving by QR code, its transaction history and
 * the devices signed in to the account. @pollar/react 0.12.0 mounts these
 * modals inside <PollarProvider> when `usePollar().openXModal()` is called;
 * their stylesheet is loaded with this component, which the dashboard loads
 * only for Google savers.
 */
import "@pollar/react/styles.css";
import { Component, type ReactNode } from "react";
import { usePollar } from "@pollar/react";
import { Card } from "./ui";

type Shortcut = { key: string; label: string; hint: string; open: unknown; icon: ReactNode };

const iconProps = {
  "aria-hidden": true,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  className: "size-5 shrink-0",
};

const ICONS = {
  balance: (
    <svg {...iconProps}>
      <rect x="3" y="6" width="18" height="13" rx="3" />
      <path d="M16 12.5h2M3 10h18" />
    </svg>
  ),
  receive: (
    <svg {...iconProps}>
      <rect x="4" y="4" width="6" height="6" rx="1" />
      <rect x="14" y="4" width="6" height="6" rx="1" />
      <rect x="4" y="14" width="6" height="6" rx="1" />
      <path d="M14 14h2v2M20 14v6h-6v-2M17 17h.01" />
    </svg>
  ),
  history: (
    <svg {...iconProps}>
      <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" />
      <path d="M12 8v4l3 2" />
    </svg>
  ),
  sessions: (
    <svg {...iconProps}>
      <rect x="3" y="5" width="13" height="10" rx="2" />
      <rect x="15" y="9" width="6" height="11" rx="1.5" />
      <path d="M6 19h6" />
    </svg>
  ),
};

function Shortcuts() {
  const pollar = usePollar();
  const shortcuts: Shortcut[] = [
    { key: "balance", label: "Wallet balance", hint: "Dollars in your account, not your savings", open: pollar.openWalletBalanceModal, icon: ICONS.balance },
    { key: "receive", label: "Receive", hint: "Your address as a QR code", open: pollar.openReceiveModal, icon: ICONS.receive },
    { key: "history", label: "Wallet history", hint: "Transfers in and out of your account", open: pollar.openTxHistoryModal, icon: ICONS.history },
    { key: "sessions", label: "Devices", hint: "Where you're signed in", open: pollar.openSessionsModal, icon: ICONS.sessions },
  ];
  // A modal this SDK build does not offer: no button.
  const available = shortcuts.filter((s): s is Shortcut & { open: () => void } => typeof s.open === "function");
  if (available.length === 0) return null;

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">Your Google account wallet</h2>
        <p className="text-xs text-muted">Managed by Pollar · Solana devnet</p>
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {available.map((s) => (
          <li key={s.key} className="min-w-0">
            <button
              type="button"
              onClick={() => s.open()}
              aria-haspopup="dialog"
              className="flex h-full min-h-14 w-full items-center gap-2.5 rounded-2xl border border-line bg-white px-3 py-2 text-left transition-colors hover:border-ink/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <span className="text-brand">{s.icon}</span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold leading-tight">{s.label}</span>
                <span className="mt-0.5 hidden text-xs leading-tight text-muted min-[420px]:block">{s.hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** If the Pollar SDK is missing or throws, the dashboard simply goes without these shortcuts. */
class QuietBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** For Google (Pollar) savers only: render it inside <PollarProvider>, which a Pollar session always is. */
export function PollarAccountBar() {
  return (
    <QuietBoundary>
      <Shortcuts />
    </QuietBoundary>
  );
}
