import type { Metadata } from "next";
import { GrantsList } from "@/components/GrantsList";
import { PostGrantsForm } from "@/components/PostGrants";

export const metadata: Metadata = {
  title: "Fair Grants",
  description:
    "Give grants by a draw anyone can check, on Solana devnet with test dollars. People apply with Google sign-in or a wallet; the applicant list is locked before any random number exists, and the program picks and pays the recipients.",
};

const STEPS = [
  { title: "Post and fund", text: "A sponsor posts N grants of $X with who can apply, and funds the draw's own vault before the deadline." },
  { title: "Apply", text: "People apply with Google sign-in or a wallet. The list is public, and so is every removal before the deadline." },
  {
    title: "Lock, then pick",
    text: "At the deadline the list is locked first, with only the grants the vault can pay on offer. The program then picks from two later block hashes.",
  },
  { title: "Paid and checked", text: "Each recipient is paid from the vault, and anyone can recompute every step in the browser." },
];

export default function GrantsPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand">Fair Grants</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Grants picked by a draw anyone can check</h1>
      <p className="mt-3 max-w-2xl text-lg text-muted">
        When there are more good applicants than grants, a sponsor can let chance decide, and prove it. The applicant list is
        locked before any random number exists, then a Solana program picks the recipients and pays them, and anyone can re-check
        every step in the browser.
      </p>
      <p className="mt-4 rounded-2xl border border-line bg-card px-4 py-3 text-sm text-muted">
        <span className="font-semibold text-ink">Why it matters:</span> the US voided its DV-2012 visa lottery after a coding
        error, and New Zealand&apos;s Health Research Council funds grants by lottery using Excel&apos;s Rand(). Draws like these
        deserve a result anyone can check.
      </p>

      <ol className="mt-6 grid gap-3 sm:grid-cols-2">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-3 rounded-2xl border border-line bg-card p-4">
            <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold text-white">
              {i + 1}
            </span>
            <span>
              <span className="block font-semibold">{s.title}</span>
              <span className="mt-0.5 block text-sm text-muted">{s.text}</span>
            </span>
          </li>
        ))}
      </ol>

      <section aria-labelledby="grant-draws" className="mt-10">
        <h2 id="grant-draws" className="text-2xl font-semibold tracking-tight">
          Grant draws
        </h2>
        <p className="mt-1 text-sm text-muted">Open ones first. Tap one to apply, watch the pick or verify it.</p>
        <div className="mt-4">
          <GrantsList />
        </div>
      </section>

      <section id="post-grants" aria-labelledby="post-grants-title" className="mt-12 scroll-mt-24">
        <h2 id="post-grants-title" className="text-2xl font-semibold tracking-tight">
          Post grants
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          For an NGO, a school, an alumni group or a company. Set the amount to 0 to hand out places instead of money, such as
          school seats or turn order. On devnet, grants are sponsor-funded test dollars with no real value.
        </p>
        <div className="mt-4">
          <PostGrantsForm />
        </div>
      </section>
    </div>
  );
}
