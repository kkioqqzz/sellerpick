import Link from "next/link";
import type { ReactNode } from "react";
import type { Product } from "@/lib/products";
import { I } from "./icons";

export const won = (n: number | null | undefined) => (n == null ? "-" : `${n.toLocaleString("ko-KR")}원`);

const STATUS: Record<Product["status"], [string, string]> = {
  draft: ["", "상세페이지 전"],
  generated: ["blue", "업로드 대기"],
  uploading: ["blue", "올리는 중"],
  uploaded: ["green", "테무 등록됨"],
  upload_failed: ["red", "업로드 실패"],
};

export function StatusDot({ status }: { status: Product["status"] }) {
  const [color, label] = STATUS[status];
  return <span className={`dot ${color}`}>{label}</span>;
}

export type Search = Promise<Record<string, string | string[] | undefined>>;

export async function Flash({ searchParams, ok = {} }: { searchParams: Search; ok?: Record<string, string> }) {
  const q = await searchParams;
  const error = typeof q.error === "string" ? q.error : null;
  const done = Object.keys(ok).find((k) => q[k]);
  return (
    <>
      {error && <div className="alert" role="alert">{error}</div>}
      {done && <div className="note" role="status">{ok[done]}</div>}
    </>
  );
}

/** 화면 머리: 뒤로 가기(있으면) + 제목 + 오른쪽 둥근 버튼들. */
export function Top({ title, back, children }: { title: ReactNode; back?: string; children?: ReactNode }) {
  return (
    <div className="top">
      {back && <Link className="ib" href={back} aria-label="뒤로"><I name="back" /></Link>}
      <h1>{title}</h1>
      {children}
    </div>
  );
}
