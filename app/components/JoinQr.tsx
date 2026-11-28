import { qrSvg, qrSvgFile, svgDataUrl } from "@/lib/qr";
import { cx } from "./ui";

type Props = {
  /** The circle's join link, e.g. https://<site>/c/<id> (lib/actions/urls circleUrl). */
  url: string;
  /** The circle's id, for the downloaded file's name. */
  poolId: string;
  className?: string;
};

/**
 * A QR code that opens a circle's join link: show it on a screen, or download
 * it and print it for a meetup or a class. The page renders it on the server
 * (app/c/[poolId]/page.tsx), so the QR encoder never ships to the browser.
 */
export function JoinQr({ url, poolId, className }: Props) {
  const code = qrSvg(url);
  const shown = url.replace(/^https?:\/\//, "");
  const file = svgDataUrl(qrSvgFile(code, { title: `Join LuckySave circle #${poolId}: ${url}`, color: "#0f1f1c" }));
  return (
    <figure className={cx("flex items-center gap-3 rounded-2xl border border-line bg-paper p-3 min-[400px]:gap-4", className)}>
      <svg
        role="img"
        aria-label={`QR code that opens ${shown}`}
        viewBox={`0 0 ${code.size} ${code.size}`}
        shapeRendering="crispEdges"
        className="size-28 shrink-0 rounded-xl bg-white text-ink min-[400px]:size-32"
      >
        <path d={code.path} fill="currentColor" />
      </svg>
      <figcaption className="min-w-0 text-sm">
        <p className="font-semibold text-ink">Scan to join</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Point a phone camera at the code to open this circle. Handy at a meetup, in class or on a poster.
        </p>
        <p className="mt-1 truncate font-mono text-[11px] text-muted" title={url}>
          {shown}
        </p>
        <a
          href={file}
          download={`luckysave-circle-${poolId}-qr.svg`}
          className="mt-1 inline-flex min-h-9 items-center gap-1.5 rounded-lg text-xs font-semibold text-brand underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <DownloadIcon />
          Download the QR code
        </a>
      </figcaption>
    </figure>
  );
}

function DownloadIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19h14" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
