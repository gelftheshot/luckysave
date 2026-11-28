/**
 * QR codes as SVG, encoded by qrcode-generator (MIT, no dependencies).
 *
 * components/JoinQr renders these on the server, so the encoder never ships
 * to the browser: the page gets one small <path>.
 */
import qrcode from "qrcode-generator";

/** Error correction: M restores up to about 15% of a damaged or smudged code. */
export type QrLevel = "L" | "M" | "Q" | "H";

/** Light modules around the code (the QR spec's quiet zone), which scanners need to find it. */
export const QR_QUIET_ZONE = 4;

export type QrSvg = {
  /** Modules per side, quiet zone included: the SVG's viewBox is `0 0 size size`. */
  size: number;
  /** The dark modules as one SVG path, one rectangle per run of dark modules in a row. */
  path: string;
};

/** `text` as UTF-8, one character per byte: qrcode-generator's byte mode stores the low byte of each character. */
function utf8Binary(text: string): string {
  let out = "";
  for (const byte of new TextEncoder().encode(text)) out += String.fromCharCode(byte);
  return out;
}

/** The modules of the smallest QR code that holds `text` (byte mode): true is dark. Row by row, top to bottom. */
export function qrMatrix(text: string, level: QrLevel = "M"): boolean[][] {
  const qr = qrcode(0, level);
  qr.addData(utf8Binary(text), "Byte");
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, row) => Array.from({ length: n }, (_, col) => qr.isDark(row, col)));
}

/** The QR code for `text` as an SVG path, with a quiet zone of `margin` modules. */
export function qrSvg(text: string, opts: { level?: QrLevel; margin?: number } = {}): QrSvg {
  const matrix = qrMatrix(text, opts.level);
  const margin = opts.margin ?? QR_QUIET_ZONE;
  let path = "";
  matrix.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x++;
        continue;
      }
      let end = x;
      while (end < row.length && row[end]) end++;
      path += `M${x + margin} ${y + margin}h${end - x}v1h${x - end}z`;
      x = end;
    }
  });
  return { size: matrix.length + 2 * margin, path };
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** A standalone .svg file of the code: dark modules on white, about 10 px a module, ready to print. */
export function qrSvgFile(svg: QrSvg, opts: { title?: string; color?: string } = {}): string {
  const px = svg.size * 10;
  const title = opts.title ? `<title>${escapeXml(opts.title)}</title>` : "";
  const color = /^#[0-9a-f]{3,8}$/i.test(opts.color ?? "") ? opts.color : "#000000";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svg.size} ${svg.size}" width="${px}" height="${px}" shape-rendering="crispEdges">` +
    `${title}<rect width="${svg.size}" height="${svg.size}" fill="#ffffff"/><path d="${svg.path}" fill="${color}"/></svg>`
  );
}

/** `data:` URL of an SVG file, for an <a download> link that needs no server route. */
export function svgDataUrl(svgFile: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgFile)}`;
}
