import { isMockMode } from "@/lib/config";

export function DemoBanner() {
  if (!isMockMode) return null;
  return (
    <div className="bg-gold-soft px-4 py-2 text-center text-xs font-medium text-gold sm:text-sm">
      Demo mode: sample data, nothing touches the blockchain. It resets when you reload the page.
    </div>
  );
}
