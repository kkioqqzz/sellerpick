import type { Product } from "@/lib/products";

export function ProductFields({ p }: { p?: Product }) {
  return (
    <>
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
    </>
  );
}
