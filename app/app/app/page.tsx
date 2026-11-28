import type { Metadata } from "next";
import { Dashboard } from "@/components/Dashboard";

export const metadata: Metadata = {
  title: "My savings",
  description:
    "Your LuckySave balance, when your savings count, test dollars, and saving or withdrawing on Solana devnet. Savers pay no gas with Google sign-in.",
};

export default function AppPage() {
  return <Dashboard />;
}
