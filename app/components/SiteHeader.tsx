"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/session";
import { cx } from "./ui";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight text-ink">
      <span aria-hidden className="grid size-8 place-items-center rounded-xl bg-brand text-sm font-bold text-white">
        L
      </span>
      LuckySave
    </Link>
  );
}

const NAV = [
  { href: "/draws", label: "Draws" },
  { href: "/live", label: "Live" },
];

export function SiteHeader() {
  const pathname = usePathname();
  const { session } = useSession();
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-paper/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4">
        <Logo />
        <nav className="flex items-center gap-1 text-sm font-medium">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cx(
                "rounded-xl px-3 py-2 transition-colors hover:bg-white",
                pathname.startsWith(item.href) ? "text-ink" : "text-muted",
              )}
            >
              {item.label}
            </Link>
          ))}
          <Link
            href="/app"
            className={cx(
              "ml-1 whitespace-nowrap rounded-xl px-3 py-2 font-semibold transition-colors",
              session ? "bg-brand-soft text-brand-deep hover:bg-brand/15" : "bg-ink text-white hover:bg-ink/85",
            )}
          >
            {session ? "My savings" : "Sign in"}
          </Link>
        </nav>
      </div>
    </header>
  );
}
