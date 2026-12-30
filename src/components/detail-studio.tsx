"use client";

import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { editTextAction } from "@/app/actions";

const WIDTHS = [[860, "860px"], [780, "780px 쿠팡"]] as const;
const SLICE = 2000; // 한 장 높이. 긴 이미지를 못 올리는 곳이 많아서 나눠서 내려받는다.

/** 상세페이지 미리보기: 화면 폭에 맞춰 줄여 보여 주고, 글자를 눌러 고치고, 이미지로 내려받는다. */
export function DetailStudio({ productId, fileName, children }: { productId: string; fileName: string; children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState(false);
  const [width, setWidth] = useState<number>(860);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exporting = useRef(false);

  useEffect(() => {
    const el = wrap.current!;
    const fit = () => {
      if (exporting.current) return; // 내려받는 동안은 원래 크기(860px) 그대로
      const page = el.querySelector<HTMLElement>(".dp");
      const z = String(Math.min(1, el.clientWidth / 860));
      page?.style.setProperty("zoom", z);
      page?.style.setProperty("--z", z); // 섹션 도구는 줄이지 않고 원래 크기로 보이게
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, []);

  // 새로 그려질 때마다(저장 뒤 포함) 글자 칸을 고칠 수 있게/없게 맞춘다.
  useEffect(() => {
    wrap.current!.querySelectorAll<HTMLElement>("[data-path]").forEach((n) => {
      try { n.contentEditable = editing ? "plaintext-only" : "false"; } catch { n.contentEditable = String(editing); }
    });
  });

  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const n = e.target as HTMLElement;
    if (n.dataset.path) n.dataset.orig = n.innerText;
  };
  const onBlur = async (e: FocusEvent<HTMLDivElement>) => {
    const n = e.target as HTMLElement;
    const path = n.dataset.path;
    if (!editing || !path || n.innerText === n.dataset.orig) return;
    setError(null);
    const err = await editTextAction(productId, path, n.innerText);
    if (err) { setError(err); n.innerText = n.dataset.orig ?? ""; }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = e.target as HTMLElement;
    if (!n.dataset.path) return;
    if (e.key === "Escape") { n.innerText = n.dataset.orig ?? ""; n.blur(); }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); n.blur(); }
  };

  /** 원래 크기(860px)로 펼친 채 fn을 돌리고 다시 줄인다. */
  async function atFullSize(fn: (page: HTMLElement) => Promise<void>) {
    setBusy(true);
    setError(null);
    setEditing(false);
    const el = wrap.current!;
    el.classList.remove("editing");
    const page = el.querySelector<HTMLElement>(".dp")!;
    const zoom = page.style.zoom;
    exporting.current = true;
    page.style.zoom = "1";
    try {
      await document.fonts.ready;
      await fn(page);
    } catch (e) {
      console.error(e);
      setError("파일로 만들지 못했어요. 잠시 후 다시 해 주세요.");
    } finally {
      page.style.zoom = zoom;
      exporting.current = false;
      setBusy(false);
    }
  }

  const editable = (kind: string) => {
    if (!kind) return;
    void atFullSize(async (page) => {
      const m = await import("@/lib/detail-export");
      await (kind === "pptx" ? m.exportPptx : m.exportHtml)(page, fileName);
    });
  };

  async function download() {
    setBusy(true);
    setError(null);
    setEditing(false);
    const el = wrap.current!;
    el.classList.remove("editing");
    const page = el.querySelector<HTMLElement>(".dp")!;
    const zoom = page.style.zoom;
    exporting.current = true;
    page.style.zoom = "1";
    try {
      const { toCanvas } = await import("html-to-image");
      await document.fonts.ready;
      const all = await toCanvas(page, {
        pixelRatio: width / 860,
        filter: (n) => !(n instanceof HTMLElement && n.classList.contains("dp-tools")),
      });
      const parts = Math.ceil(all.height / SLICE);
      for (let i = 0; i < parts; i++) {
        const c = document.createElement("canvas");
        c.width = all.width;
        c.height = Math.min(SLICE, all.height - i * SLICE);
        c.getContext("2d")!.drawImage(all, 0, -i * SLICE);
        const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error())), "image/jpeg", 0.92));
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${fileName}-${width}-${String(i + 1).padStart(2, "0")}.jpg`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        await new Promise((r) => setTimeout(r, 250));
      }
    } catch (e) {
      console.error(e);
      setError("이미지로 만들지 못했어요. 잠시 후 다시 해 주세요.");
    } finally {
      page.style.zoom = zoom;
      exporting.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <div className="studio">
        <button type="button" className="btn sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          {editing ? "고치기 끝" : "글자·섹션 고치기"}
        </button>
        <button type="button" className="btn sm" aria-pressed={phone} onClick={() => setPhone(!phone)}>{phone ? "원래 폭" : "폰 폭으로 보기"}</button>
        <span className="grow" />
        <select aria-label="수정용 파일로 받기" value="" disabled={busy} onChange={(e) => editable(e.target.value)}>
          <option value="">수정용 파일로 받기</option>
          <option value="pptx">파워포인트 (.pptx)</option>
          <option value="html">글자 고치기 HTML</option>
        </select>
        <select aria-label="이미지 폭" value={width} onChange={(e) => setWidth(Number(e.target.value))}>
          {WIDTHS.map(([w, label]) => <option key={w} value={w}>{label}</option>)}
        </select>
        <button type="button" className="btn sm" onClick={download} disabled={busy}>{busy ? "만드는 중…" : "이미지로 받기"}</button>
      </div>
      {editing && <p className="hint" style={{ margin: "0 0 12px" }}>글자를 누르면 바로 고쳐져요. Enter로 저장, Esc로 취소. 섹션 오른쪽 위에서 순서를 바꾸거나 숨길 수 있어요.</p>}
      {error && <div className="alert" role="alert">{error}</div>}
      <div ref={wrap} className={`dpwrap${editing ? " editing" : ""}${phone ? " phone" : ""}`} onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}>
        {children}
      </div>
    </>
  );
}
