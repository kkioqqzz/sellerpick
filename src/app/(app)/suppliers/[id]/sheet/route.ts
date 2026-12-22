import { currentSeller } from "@/lib/auth";
import { purchaseSheet, sheetText } from "@/lib/orders";
import { fileResponse } from "@/lib/order-sheet";

// 발주서 내려받기. 기본은 아직 안 보낸 새 발주만(없으면 송장 대기 전체), ?all=1 이면 송장 대기 전체(다시 보내기용).
// ?copy=1 이면 클립보드에 넣을 탭 구분 글을 준다.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSeller();
  if (!s) return new Response("로그인이 필요해요", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("없는 공급처예요", { status: 404 });
  const q = new URL(req.url).searchParams, all = q.has("all");
  if (q.has("copy")) {
    let t = await sheetText(s.id, id, !all);
    if (!t.count && !all) t = await sheetText(s.id, id, false);
    return new Response(t.text, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-sheet-count": String(t.count) } });
  }
  let sheet = await purchaseSheet(s.id, id, { onlyNew: !all });
  if (!sheet.count && !all) sheet = await purchaseSheet(s.id, id);
  return fileResponse(sheet);
}
