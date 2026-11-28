import type { Metadata } from "next";
import { CheatSandbox } from "@/components/CheatSandbox";
import { Card } from "@/components/ui";
import { config, isMockMode } from "@/lib/config";
import { explorerAddress } from "@/lib/format";

export const metadata: Metadata = {
  title: "Try to cheat",
  description:
    "Don't trust us. Try to cheat. Run real attack transactions against LuckySave's live devnet program in your browser, with no wallet, and see the program refuse each one.",
};

/** The README's table of what the program guarantees, each with the program test that checks it. */
const RULES_URL =
  "https://github.com/gelftheshot/luckysave/blob/main/README.md#what-the-program-guarantees-and-the-tests-that-check-it";
const SCRIPT_URL = "https://github.com/gelftheshot/luckysave/blob/main/app/scripts/check-cheats.mjs";

export default function TryToCheatPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand">Security sandbox</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">Don&apos;t trust us. Try to cheat.</h1>
      <p className="mt-3 text-muted">
        Each button sends a real attack transaction to LuckySave&apos;s program on Solana devnet as a simulation. Nothing is
        saved, nothing is paid, and you don&apos;t need a wallet. Then you see the program&apos;s own answer: the error it
        returned, the rule behind it, and its raw logs.
      </p>

      <div className="mt-6">
        {isMockMode ? (
          <Card>
            <p className="font-semibold">The sandbox needs the live devnet program.</p>
            <p className="mt-1 text-sm text-muted">
              This copy of LuckySave runs on sample data, so there is no program to attack. Open the deployed site to try
              it.
            </p>
          </Card>
        ) : (
          <CheatSandbox />
        )}
      </div>

      <section aria-labelledby="how-it-works" className="mt-10">
        <h2 id="how-it-works" className="text-xl font-semibold tracking-tight">
          How this works
        </h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-muted marker:text-line">
          <li>
            A simulation runs the live program on a devnet node exactly as a real transaction would, then throws the result
            away: nothing lands on chain and no fee is paid.
          </li>
          <li>
            Simulations skip signature checks, so each attack even gets to pretend to be the signer it needs: a saver, or
            LuckySave&apos;s own server key. The program still refuses, because these rules are checked by the program on
            Solana, not by this website.
          </li>
          <li>
            The accounts are real and read live: real savers, each circle&apos;s vault and server key. The server key pays
            the simulated fee only because a simulation needs an account that holds devnet SOL.
          </li>
          <li>
            &ldquo;Re-check in Solana Explorer&rdquo; opens the same transaction in Solana Explorer&apos;s inspector, a tool
            we don&apos;t run, where you can simulate it again.
          </li>
          <li>
            The draw mixes block hashes from two separate leader windows, usually produced by two different validators:
            much harder to rig than a single block hash, but not impossible. A verifiable random function (VRF) is the
            upgrade path.
          </li>
          <li>This is devnet: deposits and prizes are test dollars with no real value.</li>
        </ul>
      </section>

      <nav
        aria-label="Check it yourself"
        className="mt-8 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-5 text-sm font-semibold"
      >
        <a
          href={explorerAddress(config.programId)}
          target="_blank"
          rel="noreferrer"
          className="text-brand underline-offset-4 hover:underline"
        >
          The program on Solana Explorer
        </a>
        <a href={RULES_URL} target="_blank" rel="noreferrer" className="text-brand underline-offset-4 hover:underline">
          Every rule, and the test that checks it
        </a>
        <a href={SCRIPT_URL} target="_blank" rel="noreferrer" className="text-brand underline-offset-4 hover:underline">
          Run these attacks from a terminal
        </a>
      </nav>
    </div>
  );
}
