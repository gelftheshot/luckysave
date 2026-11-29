"use client";

import { useMemo, type ReactNode } from "react";
import { SWRConfig } from "swr";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { config } from "@/lib/config";
import { useDemoRevalidation } from "@/lib/hooks";
import { rpcFetch } from "@/lib/rpcFetch";
import { SessionProvider } from "@/lib/session";
import { PollarLayer } from "./PollarLayer";

// Reads stay under the public RPC's rate limit and retry a 429 quietly (lib/rpcFetch.ts).
const CONNECTION_CONFIG = { commitment: "confirmed" as const, fetch: rpcFetch };

function DemoSync() {
  useDemoRevalidation();
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  // Phantom also registers through the Wallet Standard; listing its adapter
  // keeps an install link available when the extension is missing.
  const wallets = useMemo(() => [new PhantomWalletAdapter()], []);
  return (
    <SWRConfig value={{ revalidateOnFocus: true, errorRetryCount: 3 }}>
      <ConnectionProvider endpoint={config.rpcUrl} config={CONNECTION_CONFIG}>
        <WalletProvider wallets={wallets} autoConnect>
          <PollarLayer>
            <SessionProvider>
              <DemoSync />
              {children}
            </SessionProvider>
          </PollarLayer>
        </WalletProvider>
      </ConnectionProvider>
    </SWRConfig>
  );
}
