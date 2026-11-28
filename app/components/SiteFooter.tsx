import Image from "next/image";
import Link from "next/link";
import { config, isMockMode } from "@/lib/config";
import { explorerAddress } from "@/lib/format";
import logo from "@/public/images/logo.png";

const SOURCE_URL = "https://github.com/gelftheshot/luckysave";

const LINK = "rounded hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

const SAVE_LINKS = [
  { href: "/app", label: "Start saving" },
  { href: "/circles", label: "Prize circles" },
  { href: "/live", label: "Live draw" },
  { href: "/draws", label: "Check past draws" },
  { href: "/winners", label: "Winners" },
];

const TRUST_LINKS = [
  { href: "/grants", label: "Fair Grants" },
  { href: "/try-to-cheat", label: "Try to cheat" },
];

function ExternalLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-line/70">
      <div className="mx-auto grid max-w-5xl gap-8 px-4 py-8 text-sm text-muted sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="max-w-md">
          <Image src={logo} alt="LuckySave" className="h-8 w-auto" sizes="128px" />
          <p className="mt-3 font-medium text-ink">LuckySave: chance, used for good.</p>
          <p className="mt-3 inline-flex rounded-full border border-gold/25 bg-gold-soft px-3 py-1 text-xs font-semibold text-gold">
            Devnet demo: test dollars only
          </p>
          <p className="mt-3">
            This prototype uses test tokens on Solana devnet, with no real value. Your deposit is never used for prizes. A
            future real-money version would carry risks, including smart-contract risk.
          </p>
        </div>
        <nav aria-label="Save & Win">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">Save &amp; Win</h2>
          <ul className="mt-3 space-y-2">
            {SAVE_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className={LINK}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="Grants and trust">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink">Grants &amp; trust</h2>
          <ul className="mt-3 space-y-2">
            {TRUST_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className={LINK}>
                  {link.label}
                </Link>
              </li>
            ))}
            {!isMockMode && (
              <li>
                <ExternalLink href={explorerAddress(config.programId)}>Program on Solana Explorer</ExternalLink>
              </li>
            )}
            <li>
              <ExternalLink href={SOURCE_URL}>Source code on GitHub</ExternalLink>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
