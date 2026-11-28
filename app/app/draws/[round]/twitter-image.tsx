// X reads twitter:image rather than og:image. Without this file it would show the site-wide
// app/twitter-image.png, so a shared draw gets the same picture of the win as every other app.
export { default, alt, size, contentType } from "./opengraph-image";

// Route segment config is read from this file itself, so it is repeated here rather than re-exported.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
