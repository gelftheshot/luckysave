// X reads twitter:image rather than og:image, so it gets the same picture as every other app.
export { default, alt, size, contentType } from "./opengraph-image";

// Route segment config is read from this file itself, so it is repeated here rather than re-exported.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
