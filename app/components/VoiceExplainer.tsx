"use client";

import { useState } from "react";
import { cx } from "@/components/ui";
import data from "@/lib/voice-explainers.json";

// A spoken explainer of LuckySave in five languages, for people who would rather listen than read. The MP3s in
// public/voice/ were made with the ElevenLabs text-to-speech API (scripts/generate-voice.mjs) from the texts in
// lib/voice-explainers.json, which the transcript below shows.

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

export function VoiceExplainer() {
  const [lang, setLang] = useState(data.explainers[0].lang);
  // Picking a language is a click, so the browser lets the new recording start on its own after that.
  const [picked, setPicked] = useState(false);
  const current = data.explainers.find((e) => e.lang === lang) ?? data.explainers[0];

  return (
    <section aria-labelledby="listen-heading" className="mt-6 max-w-md rounded-2xl border border-line p-4">
      <h2 id="listen-heading" className="text-sm font-semibold">
        Listen: how LuckySave works
      </h2>
      <div role="group" aria-label="Language" className="mt-3 flex flex-wrap gap-2">
        {data.explainers.map((e) => (
          <button
            key={e.lang}
            type="button"
            lang={e.lang}
            aria-pressed={e.lang === lang}
            onClick={() => {
              setLang(e.lang);
              setPicked(true);
            }}
            className={cx(
              "min-h-9 rounded-full border px-3 text-sm font-medium transition-colors",
              e.lang === lang ? "border-brand bg-brand-soft text-brand-deep" : "border-line text-muted hover:text-ink",
              FOCUS,
            )}
          >
            {e.label}
          </button>
        ))}
      </div>
      <audio
        key={current.lang}
        controls
        preload="none"
        autoPlay={picked}
        src={`/voice/${current.lang}.mp3`}
        className="mt-3 w-full"
      />
      <details className="mt-2 text-sm text-muted">
        <summary className={cx("cursor-pointer rounded", FOCUS)}>Transcript</summary>
        <p lang={current.lang} className="mt-2">
          {current.text}
        </p>
      </details>
      <p className="mt-2 text-xs text-muted">Voice generated with ElevenLabs text-to-speech.</p>
    </section>
  );
}
