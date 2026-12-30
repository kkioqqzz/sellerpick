import { currentSeller } from "@/lib/auth";
import { trackingSheet } from "@/lib/order-import";
import { fileResponse } from "@/lib/order-sheet";

// 엑셀로 넣은 판매처에 다시 올릴 송장 파일.
export async function GET(req: Request) {
  const s = await currentSeller();
  if (!s) return new Response("로그인이 필요해요", { status: 401 });
  const f = await trackingSheet(s.id, new URL(req.url).searchParams.get("mall") ?? "");
  return f.count ? fileResponse(f) : new Response("내보낼 송장이 없어요", { status: 404 });
}
