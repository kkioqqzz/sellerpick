"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { I } from "./icons";

/** 휴대폰에서 발주서 엑셀을 카톡·문자 등으로 바로 넘긴다. 파일 공유가 안 되는 브라우저(PC 대부분)에선 안 보인다. */
export function ShareSheet({ href, name }: { href: string; name: string }) {
  const router = useRouter();
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const probe = new File([""], "a.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    setOk(!!navigator.canShare?.({ files: [probe] }));
  }, []);
  if (!ok) return null;
  return (
    <button type="button" className={`btn sm${busy ? " busy" : ""}`} disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const r = await fetch(href);
        if (!r.ok) throw new Error(await r.text());
        const file = new File([await r.blob()], decodeURIComponent(r.headers.get("content-disposition")?.split("''")[1] ?? `${name}.xlsx`), { type: r.headers.get("content-type") ?? "" });
        await navigator.share({ files: [file], title: `${name} 발주서` });
      } catch (e) {
        if ((e as Error).name !== "AbortError") alert("공유하지 못했어요. 엑셀 받기로 보내 주세요.");
      } finally {
        setBusy(false);
        router.refresh(); // 받은 발주는 '보냄'으로 바뀐다
      }
    }}><I name="share" />카톡·문자로</button>
  );
}

/** 파일을 고르면 바로 올린다. 버튼처럼 보이는 파일 고르기. */
export function FilePick({ label, accept = ".xlsx,.csv" }: { label: string; accept?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <label className={`btn sm${busy ? " busy" : ""}`} style={{ cursor: "pointer" }}>
      <I name="upload" />{busy ? "올리는 중…" : label}
      <input type="file" name="file" accept={accept} hidden onChange={(e) => {
        const el = e.currentTarget;
        if (!el.files?.length) return;
        if (!el.form?.reportValidity()) { el.value = ""; return; } // 다른 칸이 비면 알려 주고 다시 고르게
        setBusy(true); el.form.requestSubmit();
      }} />
    </label>
  );
}

/** 엑셀 받기. 받고 나면 목록을 새로 읽어 '보냄'으로 바뀐 걸 보여 준다. */
export function DownloadSheet({ href, label, primary }: { href: string; label: string; primary?: boolean }) {
  const router = useRouter();
  return <a className={`btn sm${primary ? " primary" : ""}`} href={href} download onClick={() => setTimeout(() => router.refresh(), 1500)}><I name="download" />{label}</a>;
}

/** 클립보드에 글 넣기. 사파리는 사용자 동작 안에서만 되므로 fetch 를 ClipboardItem 에 약속으로 넘긴다. */
async function copy(textOrUrl: string, isUrl = false) {
  const get = async () => {
    if (!isUrl) return textOrUrl;
    const r = await fetch(textOrUrl);
    if (!r.ok) throw new Error(await r.text());
    return r.text();
  };
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": get().then((t) => new Blob([t], { type: "text/plain" })) })]);
    return;
  }
  const text = await get();
  try { await navigator.clipboard.writeText(text); return; } catch { /* 아래 옛 방식 */ }
  const ta = Object.assign(document.createElement("textarea"), { value: text });
  document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove();
}

function useCopied() {
  const [done, setDone] = useState<string | null>(null);
  return [done, (k: string) => { setDone(k); setTimeout(() => setDone((d) => (d === k ? null : d)), 1500); }] as const;
}

/** 공급처 발주를 표째로 복사. 엑셀·구글 시트에 붙이면 칸이 나뉘고, 메신저엔 줄글로 들어간다. */
export function CopySheet({ href, label = "표 복사" }: { href: string; label?: string }) {
  const router = useRouter();
  const [done, mark] = useCopied();
  return (
    <button type="button" className="btn sm" onClick={async () => {
      try { await copy(href, true); mark("t"); router.refresh(); } catch { alert("복사하지 못했어요. 파일 받기로 보내 주세요."); }
    }} aria-live="polite"><I name={done ? "check" : "copy"} />{done ? "복사됨" : label}</button>
  );
}

/** 값 하나를 눌러서 복사. 공급처 링크 화면의 받는분·주소 같은 칸에 쓴다. */
export function CopyText({ value, children }: { value: string; children?: React.ReactNode }) {
  const [done, mark] = useCopied();
  return (
    <button type="button" className="copy" title="눌러서 복사" onClick={async () => { await copy(value); mark("v"); }}>
      {children ?? value}{done && <span className="copied">복사됨</span>}
    </button>
  );
}

/** 주문 하나를 칸별로 복사(도매몰 주문 화면에 하나씩 붙여 넣기). 펼칠 때 가리지 않은 값을 받아 온다. */
export function CopyFields({ orderId }: { orderId: string }) {
  const [info, setInfo] = useState<Record<string, string> | null>(null);
  const [err, setErr] = useState(false);
  const [done, mark] = useCopied();
  const load = () => {
    if (info || err) return;
    fetch(`/orders/${orderId}/info`).then((r) => (r.ok ? r.json() : Promise.reject())).then(setInfo, () => setErr(true));
  };
  return (
    <details onToggle={(e) => (e.currentTarget.open ? load() : null)} style={{ marginTop: 6 }}>
      <summary className="sub small" style={{ cursor: "pointer" }}>칸별로 복사</summary>
      {err ? <p className="small sub">불러오지 못했어요.</p> : !info ? <p className="small sub">불러오는 중…</p> : (
        <div className="chips">
          <button type="button" className="chip" onClick={async () => {
            await copy(`${info.받는분}\n${info.연락처}\n(${info.우편번호}) ${info.주소}\n${info.상품명} ${info.옵션} × ${info.수량}`); mark("all");
          }}>{done === "all" ? "복사됨" : "한 번에 복사"}</button>
          {Object.entries(info).filter(([, v]) => v).map(([k, v]) => (
            <button type="button" key={k} className="chip" title={v} onClick={async () => { await copy(v); mark(k); }}>
              <small>{k}</small>{done === k ? "복사됨" : v}
            </button>
          ))}
        </div>
      )}
    </details>
  );
}
