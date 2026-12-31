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
