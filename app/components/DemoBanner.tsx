import { isMockMode } from "@/lib/config";

export function DemoBanner() {
  if (!isMockMode) return null;
  return (
    <div className="bg-gold-soft px-4 py-2 text-center text-xs font-medium text-gold sm:text-sm">
      Demo mode: sample data and test money only. Set NEXT_PUBLIC_PROGRAM_ID and NEXT_PUBLIC_POOL_ID to connect the live
      pool.
    </div>
  );
}
