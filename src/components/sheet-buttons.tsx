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
      <input type="file" name="file" accept={accept} hidden onChange={(e) => { if (e.currentTarget.files?.length) { setBusy(true); e.currentTarget.form?.requestSubmit(); } }} />
    </label>
  );
}

/** 엑셀 받기. 받고 나면 목록을 새로 읽어 '보냄'으로 바뀐 걸 보여 준다. */
export function DownloadSheet({ href, label, primary }: { href: string; label: string; primary?: boolean }) {
  const router = useRouter();
  return <a className={`btn sm${primary ? " primary" : ""}`} href={href} download onClick={() => setTimeout(() => router.refresh(), 1500)}><I name="download" />{label}</a>;
}
