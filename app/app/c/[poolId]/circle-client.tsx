"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { CirclePage } from "@/components/CircleView";

/** `?created=1`, set right after the circle was created, adds the "your circle is ready" notice. */
function WithCreatedNotice({ poolId }: { poolId: string }) {
  const created = useSearchParams().get("created") === "1";
  return <CirclePage poolId={poolId} created={created} />;
}

/**
 * The circle page. The query string is read in the browser, so the server's HTML is the same for
 * every visitor and can be cached; until then the page renders without the notice.
 */
export function CircleClient({ poolId }: { poolId: string }) {
  return (
    <Suspense fallback={<CirclePage poolId={poolId} created={false} />}>
      <WithCreatedNotice poolId={poolId} />
    </Suspense>
  );
}
