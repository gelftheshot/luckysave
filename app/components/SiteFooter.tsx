import Link from "next/link";
import { config, isMockMode } from "@/lib/config";
import { explorerAddress } from "@/lib/format";

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-line/70">
      <div className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-8 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-md">
          LuckySave runs on the Solana test network with test dollars. Prizes come from interest, so the money you put in
          is never at risk.
        </p>
        <div className="flex flex-wrap gap-4">
          <Link href="/draws" className="hover:text-ink">
            How draws are verified
          </Link>
          {!isMockMode && (
            <a href={explorerAddress(config.programId)} target="_blank" rel="noreferrer" className="hover:text-ink">
              Program on Solana Explorer
            </a>
          )}
        </div>
      </div>
    </footer>
  );
}
