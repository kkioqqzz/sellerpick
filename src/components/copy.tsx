"use client";

import { useState } from "react";

/** 누르면 복사하고 잠깐 "복사했어요"로 바뀐다. */
export function CopyButton({ text, label = "복사", className = "btn sm" }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState("");
  return (
    <button type="button" className={className} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setState("복사했어요"); } catch { setState("길게 눌러 복사해 주세요"); }
      setTimeout(() => setState(""), 2000);
    }}>
      <span aria-live="polite">{state || label}</span>
    </button>
  );
}

/** SNS를 고르면 그 SNS용 링크가 나온다. */
export function LinkPicker({ base, sources }: { base: string; sources: [string, string][] }) {
  const [src, setSrc] = useState(sources[0][0]);
  const link = `${base}?s=${src}`;
  return (
    <>
      <div className="chips" role="group" aria-label="올릴 SNS">
        {sources.map(([id, name]) => (
          <button key={id} type="button" aria-pressed={id === src} onClick={() => setSrc(id)}>{name}</button>
        ))}
      </div>
      <input className="link" readOnly value={link} aria-label="내 링크" onFocus={(e) => e.currentTarget.select()} />
      <CopyButton text={link} label="링크 복사" className="btn primary" />
    </>
  );
}
