import { supplierByToken } from "@/lib/suppliers";
import { purchaseSheet } from "@/lib/orders";
import { fileResponse } from "@/lib/order-sheet";

// 공급처 전용 링크에서 송장 대기 중인 발주 전체를 발주서로 받는다. 토큰 하나로만 열린다.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const sup = await supplierByToken(token);
  if (!sup) return new Response("링크가 바뀌었거나 없는 링크예요", { status: 404 });
  return fileResponse(await purchaseSheet(sup.seller_id, sup.id));
}
