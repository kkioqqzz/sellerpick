import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSeller } from "@/lib/auth";
import { getProduct } from "@/lib/products";
import { CREDIT_COST } from "@/lib/plans";
import { generateAction, saveProductAction, uploadAction } from "../../../actions";
import { Flash, StatusDot, won, type Search } from "@/components/ui";
import { ProductFields } from "@/components/product-fields";
import { listSuppliers } from "@/lib/suppliers";

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const { id } = await params;
  const s = await requireSeller();
  const p = /^[0-9a-f-]{36}$/i.test(id) ? await getProduct(s.id, id) : null;
  if (!p) notFound();
  const suppliers = await listSuppliers(s.id);
  const d = p.detail;
  const margin = p.price_krw != null && p.cost_krw != null ? p.price_krw - p.cost_krw : null;
  const canUpload = d && (p.status === "generated" || p.status === "upload_failed");

  return (
    <>
      <div className="head">
        <div>
          <p className="sub small"><Link href="/products">상품</Link> ›</p>
          <h1>{d?.goodsName ?? p.title}</h1>
          <p><StatusDot status={p.status} />{p.temu_goods_id && <span className="sub small"> · 테무 상품번호 {p.temu_goods_id}</span>}</p>
        </div>
        <div className="actions" style={{ marginTop: 0 }}>
          <form action={generateAction.bind(null, p.id)}>
            <button className={d ? "btn" : "btn primary"} disabled={p.status === "uploading"}>
              {d ? "다시 만들기" : "상세페이지 만들기"} · 크레딧 {CREDIT_COST.detailPage}
            </button>
          </form>
          {canUpload && <form action={uploadAction.bind(null, p.id)}><button className="btn primary">테무에 올리기</button></form>}
        </div>
      </div>

      <Flash searchParams={searchParams} ok={{
        imported: "가져왔어요. 판매가와 이미지를 확인한 뒤 상세페이지를 만들어 보세요.",
        generated: "상세페이지를 만들었어요. 문구를 확인하고 고칠 곳이 있으면 고쳐서 저장하세요.",
        saved: "저장했어요.",
        uploaded: "테무에 올렸어요.",
        uploadedTest: "테스트 모드로 올렸어요(실제 테무에는 안 올라감). 설정에서 테무를 연결하면 실제로 올라가요.",
      }} />
      {p.temu_error && p.status === "upload_failed" && <div className="alert">업로드 실패: {p.temu_error}</div>}

      <form action={saveProductAction.bind(null, p.id)}>
        <div className="grid2">
          <div className="card">
            <h2>상품 정보</h2>
            {p.source_url && <p className="sub small">원본: <a href={p.source_url} target="_blank" rel="noreferrer">{new URL(p.source_url).hostname}</a></p>}
            <ProductFields p={p} suppliers={suppliers} />
            <p className="sub small" style={{ marginTop: 12 }}>예상 마진 {won(margin)} (테무 수수료·택배비 빼기 전)</p>
            {p.images.length > 0 && <div className="imgs" style={{ marginTop: 12 }}>{p.images.slice(0, 10).map((u) => <img key={u} src={u} alt="" />)}</div>}
          </div>

          <div className="card">
            <h2>상세페이지</h2>
            {!d ? (
              <p className="sub">아직 없어요. 위의 <b>상세페이지 만들기</b>를 누르면 공급사 정보로 테무용 상세페이지를 써 드려요.</p>
            ) : (
              <>
                {d.checkBeforeUpload.length > 0 && (
                  <div className="alert"><b>올리기 전에 확인하세요</b><ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{d.checkBeforeUpload.map((c) => <li key={c}>{c}</li>)}</ul></div>
                )}
                <label htmlFor="goodsName">테무 상품명</label>
                <input id="goodsName" name="goodsName" defaultValue={d.goodsName} maxLength={500} />
                <label htmlFor="headline">첫 줄 카피</label>
                <input id="headline" name="headline" defaultValue={d.headline} />
                <label htmlFor="bulletPoints">핵심 포인트 (한 줄에 하나, 최대 5개)</label>
                <textarea id="bulletPoints" name="bulletPoints" defaultValue={d.bulletPoints.join("\n")} />
                <label htmlFor="description">상품 설명</label>
                <textarea id="description" name="description" defaultValue={d.description} maxLength={2000} style={{ minHeight: 160 }} />
                <label>검색 키워드</label>
                <div className="chips">{d.searchKeywords.map((k) => <span key={k}>{k}</span>)}</div>
              </>
            )}
          </div>
        </div>
        <div className="actions" style={{ marginTop: 0, marginBottom: 16 }}><button className="btn">저장</button></div>
      </form>

      {d && (
        <div className="card preview">
          <p className="sub small">미리보기</p>
          <h3>{d.headline}</h3>
          <ul>{d.bulletPoints.map((b) => <li key={b}>{b}</li>)}</ul>
          <p style={{ whiteSpace: "pre-line" }}>{d.description}</p>
          {d.sections.map((sec, i) => (
            <section key={i}>
              <b>{sec.title}</b>
              <p style={{ whiteSpace: "pre-line" }}>{sec.body}</p>
              {sec.imageIndex != null && p.images[sec.imageIndex] && <img src={p.images[sec.imageIndex]} alt="" />}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
