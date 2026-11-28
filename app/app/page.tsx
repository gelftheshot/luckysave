import Image from "next/image";
import Link from "next/link";
import { LiveDrawBanner } from "@/components/LiveDrawBanner";
import { PoolStats } from "@/components/PoolStats";
import { SignInButtons } from "@/components/SignInButtons";
import circleBackground from "@/public/images/card-bg-3.jpg";
import heroSavers from "@/public/images/hero-savers.png";

// A static page: everything below is prerendered at build time. The circle's live numbers (PoolStats,
// LiveDrawBanner) load in the browser behind skeletons, so no request ever waits for the RPC.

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

const STEPS = [
  {
    title: "Save test dollars",
    body: "Put in as little as $1 of test USDC. Withdraw while the circle is open; saving and withdrawals pause during a draw.",
  },
  {
    title: "A separately funded prize",
    body: "On this devnet demo a sponsor funds each prize with test tokens. Your deposit is never used for prizes; lending yield is the planned source.",
  },
  {
    title: "One saver wins each draw",
    body: "Every dollar held through a full round is a ticket. The prize is added to the winner's savings, and anyone can check the draw calculation.",
  },
];

const PROMISES = [
  {
    title: "Withdraw while the circle is open",
    body: "No lock-ups and no fees. Saving and withdrawals pause while a draw runs.",
  },
  {
    title: "Withdrawals go only to the saver",
    body: "The program pays withdrawals only to the account that saved. Google-account withdrawals are submitted by LuckySave's server.",
  },
  {
    title: "Draws anyone can verify",
    body: "Every draw stores its inputs on chain, and your browser can recompute the winner.",
  },
];

export default function Home() {
  return (
    <div className="mx-auto max-w-5xl px-4">
      <section className="grid gap-8 pt-8 pb-10 sm:pt-14 lg:grid-cols-[1.05fr_1fr] lg:items-center lg:gap-12">
        <div>
          <p className="inline-flex rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand-deep">
            Prize-linked savings · Solana devnet
          </p>
          <h1 className="mt-4 text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">
            Try prize-linked savings with test dollars.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            Sign in with Google, save test USDC, and explore a group prize draw you can check yourself. Your deposit is never
            used for prizes.
          </p>
          <div className="mt-8">
            <SignInButtons />
          </div>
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
                <span aria-hidden className="mt-1 grid size-5 shrink-0 place-items-center rounded-full bg-brand text-[11px] font-bold text-white">
                  ✓
                </span>
                <span>
                  <span className="block font-semibold">{d.title}</span>
                  <span className="block text-sm text-muted">{d.body}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold">
            <Link href="/live" className="text-brand hover:underline">
              Watch the live draw →
            </Link>
            <Link href="/draws" className="text-brand hover:underline">
              Check past draws →
            </Link>
          </div>
        </div>
      </section>

      <section className="py-10">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">How it works</h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="rounded-3xl border border-line bg-card p-5">
              <span className="grid size-9 place-items-center rounded-full bg-brand text-sm font-semibold text-white">{i + 1}</span>
              <h3 className="mt-4 text-lg font-semibold">{s.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="py-10">
        <div className="relative overflow-hidden rounded-3xl border border-line bg-[#f7f4ee]">
          <Image
            src={circleBackground}
            alt=""
            fill
            sizes="(min-width: 1024px) 1024px, 100vw"
            className="hidden object-cover object-right sm:block"
          />
          <div className="relative grid gap-6 p-6 sm:p-10 lg:grid-cols-[1.3fr_1fr] lg:items-center">
            <div>
              <p className="inline-flex rounded-full bg-gold-soft px-3 py-1 text-xs font-semibold text-gold">New: Prize Circles</p>
              <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">Save together with your people</h2>
              <p className="mt-3 text-muted">
                Start a circle for your family, friends or savings club. It has its own prize pot and its own draws, and you
                invite people with one link. Deposits are never used for prizes.
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap lg:flex-col">
              <Link
                href="/circles/new"
                className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-brand px-5 font-semibold text-white hover:bg-brand-deep"
              >
                Start a circle
              </Link>
              <Link
                href="/circles"
                className="inline-flex min-h-12 items-center justify-center rounded-2xl border border-line bg-white px-5 font-semibold text-ink hover:border-ink/30"
              >
                Browse circles
              </Link>
              <p className="text-xs leading-relaxed text-muted sm:basis-full lg:basis-auto">
                Creating a circle requires Phantom. Google users can join supported circles.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="py-10">
        <div className="rounded-3xl bg-brand-deep px-6 py-8 text-white sm:px-10 sm:py-10">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">What the program guarantees, and what it doesn&apos;t</h2>
          <div className="mt-6 grid gap-6 sm:grid-cols-3">
            {PROMISES.map((p) => (
              <div key={p.title}>
                <h3 className="font-semibold">{p.title}</h3>
                <p className="mt-1 text-sm text-white/75">{p.body}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 max-w-3xl text-sm text-white/75">
            Not yet bias-proof: each draw mixes block hashes from two leader windows, but the producer of the later block could
            still bias the result by skipping its slot. A VRF (MagicBlock or ORAO) is the planned upgrade. This prototype
            has not been independently audited and uses test tokens only.
          </p>
          <Link href="/draws" className="mt-8 inline-flex rounded-2xl bg-white px-5 py-3 font-semibold text-brand-deep hover:bg-brand-soft">
            Check the draw calculation yourself
          </Link>
        </div>
      </section>
    </div>
  );
}
