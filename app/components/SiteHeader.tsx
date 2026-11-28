"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/session";
import { cx } from "./ui";

export function Logo() {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-2 text-lg font-semibold tracking-tight text-ink" aria-label="LuckySave home">
      <span aria-hidden className="grid size-8 place-items-center rounded-xl bg-brand text-sm font-bold text-white">
        L
      </span>
      <span className="max-[420px]:hidden">LuckySave</span>
    </Link>
  );
}

// On a phone there is room for two links next to the sign-in button: Winners covers the draws (each
// win links to its verify page), so Draws folds away below 640px and Live below 479px, and the logo
// shows its name from 420px (widths measured with "My savings"); both links stay one tap away on the pages.
const NAV = [
  { href: "/circles", label: "Circles", match: ["/circles", "/c/"], hide: "" },
  { href: "/winners", label: "Winners", match: ["/winners"], hide: "" },
  { href: "/draws", label: "Draws", match: ["/draws"], hide: "max-sm:hidden" },
  { href: "/live", label: "Live", match: ["/live"], hide: "max-[479px]:hidden" },
];

export function SiteHeader() {
  const pathname = usePathname();
  const { session } = useSession();
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-paper/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-2 px-4">
        <Logo />
        <nav className="flex min-w-0 items-center gap-0.5 text-sm font-medium sm:gap-1">
          {NAV.map((item) => {
            const active = item.match.some((m) => pathname.startsWith(m));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "rounded-xl px-2.5 py-2 transition-colors hover:bg-white max-[359px]:px-1.5 sm:px-3",
                  active ? "text-ink" : "text-muted",
                  item.hide,
                )}
              >
                {item.label}
              </Link>
            );
          })}
          <Link
            href="/app"
            className={cx(
              "ml-1 whitespace-nowrap rounded-xl px-3 py-2 font-semibold transition-colors max-[359px]:ml-0.5 max-[359px]:px-2",
              session ? "bg-brand-soft text-brand-deep hover:bg-brand/15" : "bg-ink text-white hover:bg-ink/85",
            )}
          >
            {session ? (
              <>
                <span className="max-[359px]:hidden">My savings</span>
                <span className="hidden max-[359px]:inline">Savings</span>
              </>
            ) : (
              "Sign in"
            )}
          </Link>
        </nav>
      </div>
    </header>
  );
}
