// Generates the spoken explainers in public/voice/ with the ElevenLabs text-to-speech API, one MP3 per language,
// from the texts in lib/voice-explainers.json. The home page plays them (components/VoiceExplainer.tsx).
//
// Usage, from app/:  ELEVENLABS_API_KEY=... node scripts/generate-voice.mjs [lang ...]
// The key can also live in ~/.config/elevenlabs.key. It is only used here, at build time; the site never sees it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const VOICE_ID = "cjVigY5qzO86Huf0OWal"; // ElevenLabs premade voice "Eric"
const FORMAT = "mp3_44100_96";

const key = process.env.ELEVENLABS_API_KEY ?? readFileSync(join(homedir(), ".config", "elevenlabs.key"), "utf8").trim();
const { model, explainers } = JSON.parse(readFileSync(new URL("../lib/voice-explainers.json", import.meta.url), "utf8"));
const only = new Set(process.argv.slice(2));

// Spoken-only spelling, so every language reads the ticker letter by letter. The transcript keeps "USDC".
const spoken = (text) => text.replace(/\bUSDC\b/g, "U S D C");

mkdirSync(new URL("../public/voice/", import.meta.url), { recursive: true });
for (const { lang, text } of explainers) {
  if (only.size && !only.has(lang)) continue;
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}?output_format=${FORMAT}`, {
    method: "POST",
    headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify({
      text: spoken(text),
      model_id: model,
      voice_settings: { stability: 0.5, similarity_boost: 0.8, style: 0.15, use_speaker_boost: true },
    }),
  });
  if (!res.ok) throw new Error(`ElevenLabs answered ${res.status} for "${lang}": ${(await res.text()).slice(0, 200)}`);
  const audio = Buffer.from(await res.arrayBuffer());
  writeFileSync(new URL(`../public/voice/${lang}.mp3`, import.meta.url), audio);
  console.log(`public/voice/${lang}.mp3  ${(audio.length / 1024).toFixed(0)} KB`);
}
