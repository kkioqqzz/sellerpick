import type { Product } from "@/lib/products";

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
