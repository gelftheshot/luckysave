import Link from "next/link";
import { LiveDrawBanner } from "@/components/LiveDrawBanner";
import { PoolStats } from "@/components/PoolStats";
import { SignInButtons } from "@/components/SignInButtons";

const STEPS = [
  {
    title: "Save in dollars",
    body: "Put in as little as 10 cents. Your savings stay in dollars and you can take them out whenever you like.",
  },
  {
    title: "Interest builds the prize",
    body: "The interest earned by everyone's savings goes into one weekly prize instead of being split into crumbs.",
  },
  {
    title: "One saver wins, nobody loses",
    body: "Every dollar is a ticket. The winner gets the prize added to their savings. Everyone keeps every cent they put in.",
  },
];

const PROMISES = [
  { title: "Withdraw anytime", body: "No lock-ups and no fees to take your money out." },
  { title: "Your money only goes back to you", body: "Withdrawals can only be paid to the account that saved." },
  { title: "Provably fair", body: "Anyone can re-check every draw, step by step, right in the browser." },
];

export default function Home() {
  return (
    <div className="mx-auto max-w-5xl px-4">
      <section className="grid gap-8 pt-10 pb-12 sm:pt-16 lg:grid-cols-[1.1fr_1fr] lg:items-start lg:gap-12">
        <div className="animate-rise">
          <p className="inline-flex rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand-deep">
            No-loss prize savings
          </p>
          <h1 className="mt-4 text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            Save in dollars. Never lose a cent. Win every week.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted">
            LuckySave turns saving into something to look forward to. Keep your money safe in dollars, and get a fair
            chance at the weekly prize just for saving.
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
