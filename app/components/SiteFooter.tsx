import Image from "next/image";
import Link from "next/link";
import { config, isMockMode } from "@/lib/config";
import { explorerAddress } from "@/lib/format";
import logo from "@/public/images/logo.png";

const SOURCE_URL = "https://github.com/gelftheshot/luckysave";

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-line/70">
      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8 text-sm text-muted sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-md">
          <Image src={logo} alt="LuckySave" className="h-8 w-auto" sizes="128px" />
          <p className="mt-3">
            This prototype uses test tokens on Solana devnet, with no real value. Your deposit is never used for prizes. A
            future real-money version would carry risks, including smart-contract risk.
          </p>
        </div>
        <nav aria-label="More about LuckySave" className="flex flex-wrap gap-x-5 gap-y-2 sm:max-w-xs sm:justify-end">
          <Link href="/draws" className="hover:text-ink">
            Check past draws
          </Link>
          <Link href="/circles" className="hover:text-ink">
            Prize circles
          </Link>
          {!isMockMode && (
            <a href={explorerAddress(config.programId)} target="_blank" rel="noreferrer" className="hover:text-ink">
              Program on Solana Explorer
            </a>
          )}
          <a href={SOURCE_URL} target="_blank" rel="noreferrer" className="hover:text-ink">
            Source code
          </a>
        </nav>
      </div>
    </footer>
  );
}
