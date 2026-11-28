// Copies the IDL produced by `anchor build` (../target/idl/luckysave.json) into
// lib/idl/luckysave.json, replacing the placeholder written from docs/SPEC.md.
// Then run `npm run check-idl` to confirm the client still matches it.
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../../target/idl/luckysave.json", import.meta.url));
const dst = fileURLToPath(new URL("../lib/idl/luckysave.json", import.meta.url));

if (!existsSync(src)) {
  console.error(`No IDL at ${src} yet. Run \`anchor build\` in the repository root first.`);
  process.exit(1);
}

const idl = JSON.parse(readFileSync(src, "utf8"));
if (!Array.isArray(idl.instructions) || !idl.metadata?.spec) {
  console.error("That file does not look like an Anchor 0.30+/1.x IDL.");
  process.exit(1);
}
copyFileSync(src, dst);
console.log(`Synced ${idl.instructions.length} instructions from target/idl (program ${idl.address}).`);
console.log("Next: npm run check-idl");
