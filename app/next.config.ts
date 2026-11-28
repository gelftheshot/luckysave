import type { NextConfig } from "next";

// cacheComponents / partialPrefetching are intentionally off: almost every
// screen reads live chain state in the browser, so there is nothing to cache
// at build time and the extra prerender rules only get in the way.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
