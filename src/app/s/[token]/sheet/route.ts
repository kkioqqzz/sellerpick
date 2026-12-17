import { supplierByToken } from "@/lib/suppliers";
import { purchaseSheet } from "@/lib/orders";

// 공급처 전용 링크에서 송장 대기 중인 발주 전체를 엑셀로 받는다. 토큰 하나로만 열린다.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const sup = await supplierByToken(token);
  if (!sup) return new Response("링크가 바뀌었거나 없는 링크예요", { status: 404 });
  const sheet = await purchaseSheet(sup.seller_id, sup.id);
  return new Response(new Uint8Array(sheet.xlsx), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="order.xlsx"; filename*=UTF-8''${encodeURIComponent(sheet.filename)}`,
      "cache-control": "no-store", "referrer-policy": "no-referrer",
    },
  });
}
