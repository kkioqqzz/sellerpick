import Link from "next/link";
import type { Product } from "@/lib/products";

export function ProductFields({ p, suppliers }: { p?: Product; suppliers: { id: string; name: string }[] }) {
  return (
    <>
      <label htmlFor="supplierId">공급사</label>
      {suppliers.length ? (
        <select id="supplierId" name="supplierId" defaultValue={p?.supplier_id ?? ""}>
          <option value="">정하지 않음</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      ) : (
        <p className="sub small">주문이 들어오면 발주할 곳이에요. <Link href="/suppliers">공급사를 먼저 추가</Link>해 주세요.</p>
      )}
      <label htmlFor="supplierCode">공급처 상품코드 (도매몰 상품번호, 있으면)</label>
      <input id="supplierCode" name="supplierCode" defaultValue={p?.supplier_code ?? ""} placeholder="예: 12345678" />
      <label htmlFor="title">상품명 (공급사 기준)</label>
      <input id="title" name="title" defaultValue={p?.title} required />
      <div className="grid2">
        <div><label htmlFor="price">테무 판매가 (원)</label><input id="price" name="price" inputMode="numeric" defaultValue={p?.price_krw ?? ""} /></div>
        <div><label htmlFor="cost">공급가 (원)</label><input id="cost" name="cost" inputMode="numeric" defaultValue={p?.cost_krw ?? ""} /></div>
      </div>
      <label htmlFor="stock">재고</label>
      <input id="stock" name="stock" inputMode="numeric" defaultValue={p?.stock ?? 0} />
      <label htmlFor="images">이미지 주소 (한 줄에 하나, 테무는 3장 이상)</label>
      <textarea id="images" name="images" defaultValue={p?.images.join("\n")} />
      <label htmlFor="sourceText">공급사 상품 설명</label>
      <textarea id="sourceText" name="sourceText" defaultValue={p?.source_text} />
      <label htmlFor="pitch">누구에게 팔고 싶어요? (안 적어도 돼요)</label>
      <input id="pitch" name="pitch" defaultValue={p?.pitch} maxLength={200} placeholder="예: 퇴근하고 지친 30대 직장인, 선물용" />
    </>
  );
}
