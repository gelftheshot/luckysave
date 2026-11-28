import { isMockMode } from "@/lib/config";

/** A strip above every page saying what this is: sample data, or Solana devnet with test tokens. */
export function DemoBanner() {
  if (isMockMode) {
    return (
      <div className="bg-gold-soft px-4 py-1.5 text-center text-xs font-medium text-gold sm:text-sm">
        Interactive preview · sample data · no blockchain transactions
      </div>
    );
  }
  return (
    <div className="bg-brand-deep px-4 py-1.5 text-center text-xs font-medium text-white/90">
      Solana devnet · test tokens with no real value
    </div>
  );
}
