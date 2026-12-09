import { currentSeller } from "@/lib/auth";
import { purchaseSheet } from "@/lib/orders";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSeller();
  if (!s) return new Response("로그인이 필요해요", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("없는 공급사예요", { status: 404 });
  const { csv } = await purchaseSheet(s.id, id);
  const name = encodeURIComponent(`발주서-${new Date().toISOString().slice(0, 10)}.csv`);
  return new Response(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename*=UTF-8''${name}`, "cache-control": "no-store" },
  });
}
