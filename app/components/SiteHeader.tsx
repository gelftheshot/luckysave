"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isNavItemActive, SITE_NAV } from "@/lib/nav";
import { useSession } from "@/lib/session";
import mark from "@/public/images/mark.png";
import { cx } from "./ui";

export function Logo() {
  return (
    <Link
      href="/"
      className="flex shrink-0 items-center gap-2 rounded-xl text-lg font-semibold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      aria-label="LuckySave home"
    >
      {/* mark.png is the jar on a cream square the colour of the page; scaling it up trims the margin around the jar. */}
      <span aria-hidden className="relative size-8 shrink-0 overflow-hidden rounded-[10px]">
        <Image src={mark} alt="" fill sizes="40px" loading="eager" className="scale-[1.2] object-cover" />
      </span>
      <span>LuckySave</span>
    </Link>
  );
}

// Below 768px the header has two rows: the logo and the account button, then all five links across the
// full width (they fit on a 360px phone, and the row scrolls sideways on anything narrower). From 768px
// it is one row. The mobile rows add up to 80px (44 + 36), so the pages' scroll-mt-20 anchors stay clear.
export function SiteHeader() {
  const pathname = usePathname();
  const { session } = useSession();
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-paper/90 backdrop-blur">
      <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 md:flex md:h-16 md:gap-2">
        <div className="col-start-1 row-start-1 flex h-11 min-w-0 items-center md:h-auto">
          <Logo />
        </div>
        <nav
          aria-label="Main"
          className="col-span-2 row-start-2 -mx-2 overflow-x-auto py-0.5 [scrollbar-width:none] md:mx-0 md:ml-auto md:overflow-visible md:py-0 [&::-webkit-scrollbar]:hidden"
        >
          <ul className="flex min-w-max items-center justify-between gap-0.5 sm:justify-start md:gap-1">
            {SITE_NAV.map((item) => {
              const active = isNavItemActive(item, pathname);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "flex h-8 items-center whitespace-nowrap rounded-xl px-2 text-sm font-medium transition-colors hover:bg-white hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand max-[379px]:text-[13px] max-[359px]:px-1.5 sm:px-3 md:h-10",
                      active ? "bg-white text-ink ring-1 ring-line ring-inset" : "text-muted",
                    )}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <Link
          href="/app"
          className={cx(
            "col-start-2 row-start-1 inline-flex h-9 items-center whitespace-nowrap rounded-xl px-3 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand md:ml-1 md:h-10",
            session ? "bg-brand-soft text-brand-deep hover:bg-brand/15" : "bg-ink text-white hover:bg-ink/85",
          )}
        >
          {session ? "My savings" : "Sign in"}
        </Link>
      </div>
    </header>
  );
}
