import Link from "next/link";
import { LiveDrawBanner } from "@/components/LiveDrawBanner";
import { PoolStats } from "@/components/PoolStats";
import { SignInButtons } from "@/components/SignInButtons";

const STEPS = [
  {
    title: "Save in dollars",
    body: "Put in as little as $1. Your savings stay in dollars and you can take them out whenever you like.",
  },
  {
    title: "Interest builds the prize",
    body: "The interest earned by everyone's savings goes into one prize per draw instead of being split into crumbs. On this devnet demo a sponsor funds it.",
  },
  {
    title: "One saver wins the prize",
    body: "Every dollar held through a full round is a ticket; new money counts from the next draw. The winner gets the prize added to their savings, and nobody's deposit is used for it.",
  },
];

const PROMISES = [
  { title: "Withdraw anytime", body: "No lock-ups and no fees to take your money out." },
  { title: "Your money only goes back to you", body: "Withdrawals can only be paid to the account that saved." },
  { title: "Re-check every draw", body: "Anyone can recompute every draw, step by step, right in the browser." },
];

export default function Home() {
  return (
    <div className="mx-auto max-w-5xl px-4">
      <section className="grid gap-8 pt-10 pb-12 sm:pt-16 lg:grid-cols-[1.1fr_1fr] lg:items-start lg:gap-12">
        <div className="animate-rise">
          <p className="inline-flex rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand-deep">
            Prize-linked savings
          </p>
          <h1 className="mt-4 text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            Save in dollars. Withdraw anytime. Win prizes.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            Prizes come only from interest (on this devnet demo a sponsor funds them). Your deposit is never used for prizes,
            and you get a chance at the prize just for saving.
          </p>
          <div className="mt-8">
            <SignInButtons />
          </div>
        </div>
        <div className="flex animate-rise flex-col gap-4 [animation-delay:120ms]">
          <LiveDrawBanner />
          <PoolStats />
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
        <div className="grid gap-6 rounded-3xl border border-line bg-card p-6 sm:p-10 lg:grid-cols-[1.3fr_1fr] lg:items-center">
          <div>
            <p className="inline-flex rounded-full bg-gold-soft px-3 py-1 text-xs font-semibold text-gold">New: prize circles</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">Save together with your people</h2>
            <p className="mt-3 text-muted">
              Start a circle for your family, friends or savings club. It gets its own prize pot and its own draws, and you
              invite people with one link. Deposits are never used for prizes.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row lg:flex-col">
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
          </div>
        </div>
      </section>

      <section className="py-10">
        <div className="rounded-3xl bg-brand-deep px-6 py-8 text-white sm:px-10 sm:py-10">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Built to be trusted</h2>
          <div className="mt-6 grid gap-6 sm:grid-cols-3">
            {PROMISES.map((p) => (
              <div key={p.title}>
                <h3 className="font-semibold">{p.title}</h3>
                <p className="mt-1 text-sm text-white/75">{p.body}</p>
              </div>
            ))}
          </div>
          <Link href="/draws" className="mt-8 inline-flex rounded-2xl bg-white px-5 py-3 font-semibold text-brand-deep hover:bg-brand-soft">
            See past draws and check them yourself
          </Link>
        </div>
      </section>
    </div>
  );
}
