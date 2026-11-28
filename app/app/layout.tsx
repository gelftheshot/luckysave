import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { preconnect } from "react-dom";
import "./globals.css";
import { DemoBanner } from "@/components/DemoBanner";
import { Providers } from "@/components/Providers";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { config, isMockMode } from "@/lib/config";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

// Absolute links in link previews: Vercel's production domain when building there, else the hackathon deployment.
const SITE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : "https://luckysave-lovat.vercel.app";

const DESCRIPTION =
  "Try prize-linked savings with test dollars on Solana devnet. Sign in with Google (no wallet app, seed phrase or gas), save test USDC alone or in a Prize Circle, and verify every draw in your browser. Your deposit is never used for prizes.";

// The share image is the file-based app/opengraph-image.png and twitter-image.png. Pages set only a title and a
// description: Next fills og:title and og:description from them, so every link preview matches its page.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "LuckySave · Prize-linked savings circles on Solana", template: "%s · LuckySave" },
  description: DESCRIPTION,
  applicationName: "LuckySave",
  openGraph: { type: "website", siteName: "LuckySave", locale: "en_US" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f6f5f1",
};

/** The RPC origin the browser reads the circle from, so its connection can open while the page loads. */
function rpcOrigin(): string | null {
  if (isMockMode) return null;
  try {
    return new URL(config.rpcUrl).origin;
  } catch {
    return null;
  }
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  const rpc = rpcOrigin();
  // The RPC is read with fetch() in CORS mode, which uses the anonymous connection pool.
  if (rpc) preconnect(rpc, { crossOrigin: "anonymous" });
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Providers>
          <DemoBanner />
          <SiteHeader />
          <main className="flex-1">{children}</main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
