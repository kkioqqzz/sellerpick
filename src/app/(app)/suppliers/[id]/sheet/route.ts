import { currentSeller } from "@/lib/auth";
import { purchaseSheet } from "@/lib/orders";

// 엑셀 발주서 내려받기. 기본은 아직 안 보낸 새 발주만, ?all=1 이면 송장 대기 중인 발주 전체(다시 보내기용).
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSeller();
  if (!s) return new Response("로그인이 필요해요", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("없는 공급처예요", { status: 404 });
  const all = new URL(req.url).searchParams.has("all");
  let sheet = await purchaseSheet(s.id, id, { onlyNew: !all });
  if (!sheet.count && !all) sheet = await purchaseSheet(s.id, id);
  return new Response(new Uint8Array(sheet.xlsx), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="order.xlsx"; filename*=UTF-8''${encodeURIComponent(sheet.filename)}`,
      "cache-control": "no-store",
      "x-sheet-count": String(sheet.count),
    },
  });
}
