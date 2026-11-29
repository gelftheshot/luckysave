import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { LiveDrawBanner } from "@/components/LiveDrawBanner";
import { PoolStats } from "@/components/PoolStats";
import { SavingsCalculator } from "@/components/SavingsCalculator";
import { SignInButtons } from "@/components/SignInButtons";
import { StatsStrip } from "@/components/StatsStrip";
import { VoiceExplainer } from "@/components/VoiceExplainer";
import { cx } from "@/components/ui";
import { RecentWinners } from "@/components/WinnersWall";
import heroSavers from "@/public/images/hero-savers.png";

// A static page: everything below is prerendered at build time. The live numbers (StatsStrip, PoolStats,
// LiveDrawBanner, RecentWinners) load in the browser behind skeletons, so no request ever waits for the RPC.
// The calculator is plain arithmetic in a small client island.

export const metadata: Metadata = {
  title: "LuckySave: chance, used for good",
  description:
    "Prize-linked savings and fair grant draws on Solana devnet, with test dollars. Save for a chance at prizes (your deposit is never used for prizes) or apply for grants with Google, and re-check every draw in your browser.",
};

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const PRIMARY_LINK = cx(
  "inline-flex min-h-12 items-center justify-center rounded-2xl bg-ink px-5 font-semibold text-white transition-colors hover:bg-ink/85",
  FOCUS,
);
const TEXT_LINK = cx("rounded font-semibold text-brand underline-offset-4 hover:underline", FOCUS);

type Door = {
  id: string;
  tone: "brand" | "gold";
  icon: ReactNode;
  audience: string;
  title: string;
  body: string;
  points: string[];
  note: string;
  cta: { href: string; label: string };
  more: { href: string; label: string }[];
};

/** The two pillars, side by side and built the same way, so neither reads as the add-on. */
const DOORS: Door[] = [
  {
    id: "save-and-win",
    tone: "brand",
    icon: <JarIcon />,
    audience: "For savers",
    title: "Save & Win",
    body: "Save dollars on your own or in a Prize Circle with your people. In every draw, one saver wins the prize.",
    points: [
      "Your deposit is never used for prizes.",
      "Withdraw your savings any time the circle is open.",
      "Regular prize draws anyone can verify in the browser.",
    ],
    note: "On devnet, prizes are sponsor-funded test dollars.",
    cta: { href: "/app", label: "Start saving" },
    more: [
      { href: "/circles", label: "Browse circles" },
      { href: "/live", label: "Watch a live draw" },
    ],
  },
  {
    id: "fair-grants",
    tone: "gold",
    icon: <GiftIcon />,
    audience: "For sponsors and applicants",
    title: "Fair Grants",
    body: "A sponsor, such as a school, an NGO or a company, posts a set number of grants. People apply with a Google account, no wallet needed.",
    points: [
      "The applicant list is locked before any random number exists.",
      "Recipients are picked and paid on-chain.",
      "Anyone can re-check who was picked, and how.",
    ],
    note: "On devnet, grants are paid in test dollars.",
    // "Explore", not "See the grants": devnet may have no grant draw open when someone looks.
    cta: { href: "/grants", label: "Explore Fair Grants" },
    more: [{ href: "/try-to-cheat", label: "Try to cheat a draw" }],
  },
];

/** What this demo does that a judge can check on the live site (docs/SPEC.md). */
const DIFFERENCES = [
  {
    title: "Google sign-in, no wallet app",
    body: "Pollar creates the wallet: no app to install, no seed phrase, and savers pay no gas (Pollar sponsors it).",
  },
  {
    title: "Prize Circles you share as Blinks",
    body: "Start a circle for your people and invite them with one link that wallets show as a Solana Blink.",
  },
  {
    title: "Draws anyone can verify",
    body: "Recompute any draw's winner in your browser from the public record on Solana.",
  },
  {
    title: "Fresh money counts from the next round",
    body: "Only money held through a full round gets tickets, so a last-minute deposit can't buy a draw.",
  },
  {
    title: "A deposit box for every saver",
    body: "Google deposits wait in a box the program can only add to its owner's savings.",
  },
];

const PROMISES = [
  {
    title: "Withdraw while the circle is open",
    body: "No lock-up, and the program takes no fee. Saving and withdrawals pause while a draw runs.",
  },
  {
    title: "Withdrawals go only to the saver",
    body: "The program pays withdrawals only to the account that saved. Google-account withdrawals are submitted by LuckySave's server.",
  },
  {
    title: "Lists are locked before the randomness",
    body: "Savers' balances and grant applicant lists are locked before the block hashes that pick the winners exist.",
  },
  {
    title: "Draws anyone can verify",
    body: "Every draw stores its inputs on chain, and your browser can recompute the result.",
  },
];

/** Facts already checked in docs/STORY.md (rows 1, 8 and 9), cited from the calculator's intro. */
const SOURCES = [
  {
    id: "source-premium-bonds",
    text: "NS&I (UK National Savings & Investments), press release, 18 Aug 2026: more than 22 million people hold Premium Bonds.",
    href: "https://www.nsandi.com/about-us/press-releases/2026/boost-for-premium-bonds-including-around-308k-extra-tax-free-prizes-plus-improved-rates-four-other-nsi-savings-products",
  },
  {
    id: "source-save-to-win",
    text: "Save to Win: 2009 Final Project Results (Michigan). Self-reported survey of 6,027 account holders.",
    href: "https://www.lcc.mn.gov/inactive/ladder/ADworkgroup/SavetoWin2009Report.pdf",
  },
];

export default function Home() {
  return (
    <div className="mx-auto max-w-5xl px-4">
      <section className="grid gap-8 pt-8 pb-8 sm:pt-14 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:gap-12">
        <div>
          <p className="inline-flex rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand-deep">
            Prize-linked savings · Fair grants · Solana devnet
          </p>
          <h1 className="mt-4 text-[2.15rem] font-semibold leading-[1.05] tracking-tight min-[400px]:text-4xl sm:text-5xl lg:text-6xl">
            <span className="text-brand">LuckySave:</span> chance, used for good.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            Save test dollars for a chance at a prize; your deposit is never used for prizes. Or give grants through a draw
            anyone can re-check in the browser.
          </p>
          <div className="mt-8">
            <SignInButtons />
          </div>
          <p className="mt-5 max-w-md text-sm text-muted">
            Just looking? No sign-in needed:{" "}
            <Link href="/live" className={TEXT_LINK}>
              watch a live draw
            </Link>
            ,{" "}
            <Link href="/winners" className={TEXT_LINK}>
              see recent winners
            </Link>{" "}
            or{" "}
            <Link href="/try-to-cheat" className={TEXT_LINK}>
              try to cheat
            </Link>
            .
          </p>
          <VoiceExplainer />
        </div>
        <div>
          <Image
            src={heroSavers}
            alt="Friends holding coins around a shared savings jar"
            placeholder="blur"
            loading="eager"
            fetchPriority="high"
            sizes="(min-width: 1024px) 470px, (min-width: 640px) 560px, calc(100vw - 32px)"
            className="mx-auto h-auto w-full max-w-xl rounded-3xl border border-line"
          />
        </div>
      </section>

      <div className="pb-4 empty:hidden">
        <StatsStrip />
      </div>

      <section aria-labelledby="pillars-heading" className="py-10">
        <div className="max-w-3xl">
          <h2 id="pillars-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Two ways to use chance for good
          </h2>
          <p className="mt-3 text-muted">
            Both pick winners the same way: the list is locked first, then the result comes from Solana block hashes that
            did not exist yet. Every input is recorded, so anyone can re-check it.
          </p>
        </div>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {DOORS.map((door) => (
            <DoorCard key={door.id} door={door} />
          ))}
        </div>
      </section>

      <section aria-labelledby="calculator-heading" className="py-10">
        <div className="max-w-3xl">
          <h2 id="calculator-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Betting vs LuckySave
          </h2>
          <p className="mt-3 text-muted">
            A ticket&apos;s price is spent, win or lose. A savings deposit is not. Prize-linked savings is not a new idea:
            more than 22 million people hold UK Premium Bonds
            <SourceRef index={0} />, and in Michigan&apos;s Save to Win pilot (2009), 56% of surveyed savers said they had not
            saved regularly before and 59% had spent money on the lottery in the previous six months
            <SourceRef index={1} />.
          </p>
        </div>
        <div className="mt-6">
          <SavingsCalculator />
        </div>
        <ol aria-label="Sources" className="mt-5 space-y-1.5 text-xs leading-relaxed text-muted">
          {SOURCES.map((source, i) => (
            <li key={source.id} id={source.id} className="flex scroll-mt-28 gap-1.5">
              <span aria-hidden className="num shrink-0 font-semibold">
                {i + 1}.
              </span>
              <span>
                {source.text}{" "}
                <a href={source.href} target="_blank" rel="noreferrer" className={cx("underline underline-offset-2 hover:text-ink", FOCUS)}>
                  Read the source<span className="sr-only"> (opens in a new tab)</span>
                </a>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="live-heading" className="grid gap-6 py-10 lg:grid-cols-[1fr_1.1fr] lg:gap-10">
        <div className="lg:col-start-1 lg:row-start-1">
          <h2 id="live-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            The main circle, live on devnet
          </h2>
          <p className="mt-3 text-muted">
            Everyone who signs in can save in LuckySave&apos;s main circle. Its prize, countdown and savers below are read
            from Solana as you watch.
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <LiveDrawBanner />
          <PoolStats />
        </div>
        <div className="lg:col-start-1 lg:row-start-2">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">What you can try here</h3>
          <ul className="mt-3 space-y-3">
            {DIFFERENCES.map((d) => (
              <li key={d.title} className="flex gap-3">
                <CheckDot tone="brand" />
                <span>
                  <span className="block font-semibold">{d.title}</span>
                  <span className="block text-sm text-muted">{d.body}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm">
            <Link href="/live" className={TEXT_LINK}>
              Watch the live draw →
            </Link>
            <Link href="/draws" className={TEXT_LINK}>
              Check past draws →
            </Link>
          </div>
        </div>
      </section>

      <div className="pb-10 empty:hidden">
        <RecentWinners />
      </div>

      <section aria-labelledby="trust-heading" className="py-10">
        <div className="rounded-3xl bg-brand-deep px-5 py-8 text-white sm:px-10 sm:py-10">
          <p className="text-xs font-semibold uppercase tracking-wider text-gold-bright">Verifiable trust</p>
          <h2 id="trust-heading" className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">
            Don&apos;t trust us — try to cheat.
          </h2>
          <p className="mt-3 max-w-2xl text-white/80">
            Every draw records its inputs on Solana, so you don&apos;t have to take our word for who won. Try to cheat a draw,
            or re-check one yourself.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link
              href="/try-to-cheat"
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-white px-5 font-semibold text-brand-deep transition-colors hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Try to cheat
            </Link>
            <Link
              href="/draws"
              className="inline-flex min-h-12 items-center justify-center rounded-2xl border border-white/35 px-5 font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Check a past draw yourself
            </Link>
          </div>
          <h3 className="mt-10 text-sm font-semibold uppercase tracking-wider text-white/70">
            What the program enforces, and what it doesn&apos;t
          </h3>
          <div className="mt-4 grid gap-6 sm:grid-cols-2">
            {PROMISES.map((p) => (
              <div key={p.title}>
                <h4 className="font-semibold">{p.title}</h4>
                <p className="mt-1 text-sm text-white/75">{p.body}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 max-w-3xl text-sm text-white/75">
            Not yet bias-proof: each draw mixes block hashes from two leader windows (normally two different validators).
            That is much harder to rig than a single block hash, not impossible: the validator that makes the later block
            could still bias the result by skipping its slot. A VRF (MagicBlock or ORAO) is the upgrade path. This prototype
            has not been independently audited and uses test tokens only.
          </p>
        </div>
      </section>
    </div>
  );
}

function DoorCard({ door }: { door: Door }) {
  return (
    <article
      aria-labelledby={`${door.id}-title`}
      className="flex h-full min-w-0 flex-col rounded-3xl border border-line bg-card p-5 shadow-sm sm:p-7"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cx(
            "grid size-11 shrink-0 place-items-center rounded-2xl",
            door.tone === "brand" ? "bg-brand-soft text-brand" : "bg-gold-soft text-gold",
          )}
        >
          {door.icon}
        </span>
        <p className="text-xs font-semibold uppercase tracking-wider text-muted">{door.audience}</p>
      </div>
      <h3 id={`${door.id}-title`} className="mt-4 text-2xl font-semibold tracking-tight">
        {door.title}
      </h3>
      <p className="mt-2 text-muted">{door.body}</p>
      <ul className="mt-5 space-y-2.5">
        {door.points.map((point) => (
          <li key={point} className="flex gap-2.5 text-sm text-ink">
            <CheckDot tone={door.tone} />
            <span>{point}</span>
          </li>
        ))}
      </ul>
      <p className="mt-5 text-xs text-muted">{door.note}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-3 pt-6">
        <Link href={door.cta.href} className={PRIMARY_LINK}>
          {door.cta.label}
        </Link>
        {door.more.map((link) => (
          <Link key={link.href} href={link.href} className={cx(TEXT_LINK, "text-sm")}>
            {link.label} →
          </Link>
        ))}
      </div>
    </article>
  );
}

function CheckDot({ tone }: { tone: "brand" | "gold" }) {
  return (
    <span
      aria-hidden
      className={cx(
        "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold text-white",
        tone === "brand" ? "bg-brand" : "bg-gold",
      )}
    >
      ✓
    </span>
  );
}

/** A footnote marker that jumps to the source listed under the calculator. */
function SourceRef({ index }: { index: number }) {
  const source = SOURCES[index];
  return (
    <sup className="ml-0.5">
      <a href={`#${source.id}`} aria-label={`Source ${index + 1}`} className={cx("rounded font-semibold text-brand hover:underline", FOCUS)}>
        {index + 1}
      </a>
    </sup>
  );
}

function JarIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8.5 3h7v3h-7z" />
      <path d="M7.5 6h9A2.5 2.5 0 0 1 19 8.5V18a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8.5A2.5 2.5 0 0 1 7.5 6Z" />
      <ellipse cx="12" cy="15.5" rx="3.75" ry="1.6" />
      <path d="m12 9 .55 1.45L14 11l-1.45.55L12 13l-.55-1.45L10 11l1.45-.55L12 9Z" />
    </svg>
  );
}

function GiftIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="8" width="17" height="4.5" rx="1.2" />
      <path d="M5 12.5V19a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6.5M12 8v13" />
      <path d="M12 8C10.5 5 7 4.5 7 6.6 7 8 10 8 12 8Zm0 0c1.5-3 5-3.5 5-1.4C17 8 14 8 12 8Z" />
    </svg>
  );
}
