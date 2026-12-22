import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { listProducts } from "@/lib/products";
import { importAction } from "../../actions";
import { Flash, StatusDot, Top, won, type Search } from "@/components/ui";

export default async function Products({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const products = await listProducts(s.id);
  return (
    <>
      <Top title="상세페이지" />
      <p className="sub" style={{ marginBottom: 12 }}>공급사 상품 주소 하나면 기획부터 디자인까지 만들어 테무에 올려요.</p>
      <Flash searchParams={searchParams} />
      <form className="card" action={importAction}>
        <h2>공급사 상품 가져오기</h2>
        <div className="inline">
          <input name="url" type="url" placeholder="공급사 상품 페이지 주소 (https://...)" required aria-label="공급사 상품 페이지 주소" />
          <button className="btn primary">가져오기</button>
        </div>
        <p className="sub small" style={{ marginTop: 8 }}>
          로그인해야 보이는 페이지는 못 가져와요. 그럴 땐 <Link href="/products/new">직접 입력</Link>해 주세요. 도매꾹 상품은 공급처에 도매꾹을 연결하면 링크로 가져와요.
          공급사가 사용을 허락한 사진과 설명만 써 주세요.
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
                {p.mall_alert && <p className="small" style={{ color: "var(--red)" }}>{p.mall_alert}</p>}
              </div>
              <StatusDot status={p.status} />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
