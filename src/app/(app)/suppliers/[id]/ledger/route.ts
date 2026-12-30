import { currentSeller } from "@/lib/auth";
import { ledgerSheet } from "@/lib/order-import";
import { fileResponse } from "@/lib/order-sheet";

// 공급처 월별 매입 명세 엑셀.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSeller();
  if (!s) return new Response("로그인이 필요해요", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("없는 공급처예요", { status: 404 });
  try { return fileResponse(await ledgerSheet(s.id, id, new URL(req.url).searchParams.get("month") ?? "")); }
  catch (e) { return new Response((e as Error).message, { status: 400 }); }
}
