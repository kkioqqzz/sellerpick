import { requireSeller } from "@/lib/auth";
import { createFromPhotosAction, createManualAction } from "../../../actions";
import { Flash, Top, type Search } from "@/components/ui";
import { ProductFields } from "@/components/product-fields";
import { listSuppliers } from "@/lib/suppliers";
import { CREDIT_COST } from "@/lib/plans";
import { MAX_PHOTOS } from "@/lib/photos";

export default async function NewProduct({ searchParams }: { searchParams: Search }) {
  const suppliers = await listSuppliers((await requireSeller()).id);
  return (
    <>
      <Top title="상품 직접 입력" back="/products" />
      <Flash searchParams={searchParams} />
      <form className="card" action={createFromPhotosAction}>
        <h2>사진으로 바로 만들기</h2>
        <p className="sub">사진 몇 장과 짧은 설명이면 돼요. 포장·라벨 글자까지 읽어서 상세페이지를 짜요.</p>
        <label htmlFor="photos">사진 (최대 {MAX_PHOTOS}장, 포장·라벨 사진이 있으면 꼭 넣어 주세요)</label>
        <input id="photos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required />
        <label htmlFor="note">어떤 상품이에요?</label>
        <textarea id="note" name="note" maxLength={2000}
          placeholder="예: 영동 캠벨포도 2kg, 공급사가 당도 보장, 산지에서 바로 보냄" />
        <label htmlFor="doc">공급사 문구 파일 (hwp·txt, 있으면)</label>
        <input id="doc" name="doc" type="file" accept=".hwp,.txt,text/plain" />
        <div className="grid2">
          <div><label htmlFor="ptitle">상품명 (안 적어도 돼요)</label><input id="ptitle" name="title" maxLength={300} /></div>
          <div><label htmlFor="pprice">테무 판매가 (원)</label><input id="pprice" name="price" inputMode="numeric" /></div>
        </div>
        <div className="actions"><button className="btn primary block">상세페이지 만들기 · 크레딧 {CREDIT_COST.detailPage}</button></div>
      </form>
      <p className="sub" style={{ margin: "16px 0 12px" }}>사진 주소와 공급사 설명을 직접 넣을 때는 아래에 적어 주세요.</p>
      <form className="card" action={createManualAction}>
        <ProductFields suppliers={suppliers} />
        <div className="actions"><button className="btn primary">저장</button></div>
      </form>
    </>
  );
}
