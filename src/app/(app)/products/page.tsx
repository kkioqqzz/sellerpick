import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { listProducts } from "@/lib/products";
import { importAction } from "../../actions";
import { Flash, StatusDot, won, type Search } from "@/components/ui";

export default async function Products({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const products = await listProducts(s.id);
  return (
    <>
      <div className="head"><div><h1>상품</h1><p className="sub">공급사 상품을 가져와 상세페이지를 만들고 테무에 올려요</p></div></div>
      <Flash searchParams={searchParams} />
      <form className="card" action={importAction}>
        <h2>공급사 상품 가져오기</h2>
        <div className="inline">
          <input name="url" type="url" placeholder="공급사 상품 페이지 주소 (https://...)" required aria-label="공급사 상품 페이지 주소" />
          <button className="btn primary">가져오기</button>
        </div>
        <p className="sub small" style={{ marginTop: 8 }}>
          로그인해야 보이는 페이지는 못 가져와요. 그럴 땐 <Link href="/products/new">직접 입력</Link>해 주세요.
        </p>
      </form>
      {products.length > 0 && (
        <div className="panel">
          {products.map((p) => (
            <Link key={p.id} className="row" href={`/products/${p.id}`}>
              {p.images[0] ? <img className="thumb" src={p.images[0]} alt="" /> : <span className="thumb" />}
              <div className="grow">
                <p className="title">{p.detail?.goodsName ?? p.title}</p>
                <p className="sub small">판매가 {won(p.price_krw)} · 공급가 {won(p.cost_krw)}</p>
              </div>
              <StatusDot status={p.status} />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
