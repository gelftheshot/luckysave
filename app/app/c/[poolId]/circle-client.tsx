"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { CirclePage } from "@/components/CircleView";

type Props = {
  poolId: string;
  /** The join QR code, rendered on the server (components/JoinQr). */
  qr?: ReactNode;
};

/** `?created=1`, set right after the circle was created, adds the "your circle is ready" notice. */
function WithCreatedNotice({ poolId, qr }: Props) {
  const created = useSearchParams().get("created") === "1";
  return <CirclePage poolId={poolId} created={created} qr={qr} />;
}

/**
 * The circle page. The query string is read in the browser, so the server's HTML is the same for
 * every visitor and can be cached; until then the page renders without the notice.
 */
export function CircleClient({ poolId, qr }: Props) {
  return (
    <Suspense fallback={<CirclePage poolId={poolId} created={false} qr={qr} />}>
      <WithCreatedNotice poolId={poolId} qr={qr} />
    </Suspense>
  );
}
