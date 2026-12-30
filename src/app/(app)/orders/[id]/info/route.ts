import { currentSeller } from "@/lib/auth";
import { orderInfo } from "@/lib/orders";

// 주문 하나의 받는 분 정보. 칸별로 눌러 복사할 때만 가리지 않은 값을 받는다.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSeller();
  if (!s) return new Response("로그인이 필요해요", { status: 401 });
  const { id } = await params;
  const info = /^[0-9a-f-]{36}$/i.test(id) ? await orderInfo(s.id, id) : null;
  return info ? Response.json(info, { headers: { "cache-control": "no-store" } }) : new Response("없는 주문이에요", { status: 404 });
}
