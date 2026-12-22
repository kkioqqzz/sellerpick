import { notFound } from "next/navigation";
import { requireSeller } from "@/lib/auth";
import { getCsSettings } from "@/lib/cs";
import { MAX_REVISIONS, getProduct } from "@/lib/products";
import { CREDIT_COST } from "@/lib/plans";
import { SHOT_PLACES } from "@/lib/detail-page";
import { SHOT_RECIPES } from "@/lib/staging";
import { BLOCKS, BLOCK_IDS, FONTS, FONT_IDS, PALETTES, PALETTE_IDS, hasBlock, orderOf } from "@/lib/detail-design";
import { blockAction, conceptAction, fontAction, generateAction, paletteAction, referenceAction, reviseAction, saveProductAction, shotsAction, uploadAction } from "../../../actions";
import { Flash, StatusDot, Top, won, type Search } from "@/components/ui";
import { I } from "@/components/icons";
import { ProductFields } from "@/components/product-fields";
import { DetailRender } from "@/components/detail-render";
import { DetailStudio } from "@/components/detail-studio";
import { listSuppliers } from "@/lib/suppliers";
import Link from "next/link";

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const { id } = await params;
  const s = await requireSeller();
  const p = /^[0-9a-f-]{36}$/i.test(id) ? await getProduct(s.id, id) : null;
  if (!p) notFound();
  const [suppliers, cs] = await Promise.all([listSuppliers(s.id), getCsSettings(s.id)]);
  const d = p.detail;
  const legacy = d && !("hero" in d); // 엔진 v2 전에 만든 것
  const margin = p.price_krw != null && p.cost_krw != null ? p.price_krw - p.cost_krw : null;
  const canUpload = d && (p.status === "generated" || p.status === "upload_failed");
  const notice = cs.shipping_info.trim() && cs.return_policy.trim() ? { shipping: cs.shipping_info, returns: cs.return_policy } : null;
  const hidden = d && !legacy ? BLOCK_IDS.filter((b) => !orderOf(d).includes(b) && hasBlock(d, b, !!notice)) : [];
  const left = MAX_REVISIONS - p.revisions;
  const shots = d && !legacy ? (d.shots ?? []).filter((x) => (SHOT_PLACES as readonly string[]).includes(x.block)) : [];

  return (
    <>
      <Top title={d?.goodsName ?? p.title} back="/products" />
      <Flash searchParams={searchParams} ok={{
        imported: "가져왔어요. 바로 상세페이지를 만들어 보세요.",
        generated: "상세페이지를 만들었어요. 글자를 눌러 고치거나, 말로 고쳐 달라고 해 보세요.",
        revised: "말한 대로 고쳤어요.",
        referenced: "레퍼런스 느낌으로 안을 하나 더 만들었어요. 탭으로 비교해 보세요.",
        saved: "저장했어요.",
        uploaded: "테무에 올렸어요.",
        shotsFailed: "연출 컷 일부는 못 만들었어요. 못 만든 컷의 크레딧은 돌려드렸어요.",
        shots: "연출 컷을 만들어 상세페이지에 걸었어요.",
        uploadedTest: "테스트 모드로 올렸어요(실제 테무에는 안 올라감). 설정에서 테무를 연결하면 실제로 올라가요.",
      }} />
      {p.temu_error && p.status === "upload_failed" && <div className="alert">업로드 실패: {p.temu_error}</div>}
      {p.mall_alert && <div className="alert">{p.mall_alert}</div>}
      <p style={{ marginBottom: 12 }}>
        <StatusDot status={p.status} />
        {p.temu_goods_id && <span className="sub small"> · 테무 상품번호 {p.temu_goods_id}</span>}
      </p>

      {!d || legacy ? (
        <form className="card" action={generateAction.bind(null, p.id)}>
          <h2>{legacy ? "새 디자인으로 다시 만들기" : "상세페이지 만들기"}</h2>
          <p className="sub">
            {legacy ? "예전 방식으로 만든 상세페이지예요. 다시 만들면 새 디자인으로 나와요." : "사진과 공급사 설명으로 기획부터 디자인까지 한 번에 만들어요. 1분쯤 걸려요."}
          </p>
          {p.images.length > 0 && <div className="imgs" style={{ marginTop: 12 }}>{p.images.slice(0, 5).map((u) => <img key={u} src={u} alt="" />)}</div>}
          <label htmlFor="pitch-now">누구에게 팔고 싶어요? (안 적어도 돼요)</label>
          <input id="pitch-now" name="pitch" defaultValue={p.pitch} maxLength={200} placeholder="예: 퇴근하고 지친 30대 직장인, 선물용" />
          <p className="hint">AI가 글을 쓰고 연출 컷을 만들어요. 올리기 전에 사실과 다른 말이 없는지 꼭 확인해 주세요. 사진과 설명은 만드는 데만 AI 회사로 보내요. <a href="/privacy">자세히</a></p>
          <div className="actions">
            <button className="btn primary block" disabled={p.status === "uploading"}>상세페이지 만들기 · 크레딧 {CREDIT_COST.detailPage}</button>
          </div>
        </form>
      ) : (
        <>
          {canUpload && (
            <form action={uploadAction.bind(null, p.id)} style={{ marginBottom: 12 }}>
              <button className="btn primary block">테무에 올리기</button>
            </form>
          )}
          {d.checkBeforeUpload.length > 0 && (
            <div className="notice bad">
              <I name="alert" />
              <div><b>올리기 전에 확인하세요</b>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{d.checkBeforeUpload.map((c) => <li key={c}>{c}</li>)}</ul>
              </div>
            </div>
          )}

          {shots.length > 0 && (
            <form className="card" action={shotsAction.bind(null, p.id)}>
              <h2>연출 컷 {shots.length}장 만들기</h2>
              <p className="sub">올린 사진을 기준으로 사진이 모자란 자리를 채워요: {shots.map((x) => SHOT_RECIPES[x.recipe].name).join(", ")}. 1~3분 걸려요.</p>
              <div className="actions"><button className="btn primary block">연출 컷 만들기 · 크레딧 {CREDIT_COST.shot * shots.length}</button></div>
            </form>
          )}

          <div className="card">
            <form className="inline" action={reviseAction.bind(null, p.id)}>
              <input name="instruction" maxLength={500} required aria-label="말로 고치기"
                placeholder="말로 고치기: 첫 줄을 선물하는 사람 입장으로 바꿔 줘" disabled={left <= 0} />
              <button className="btn" disabled={left <= 0}>고치기</button>
            </form>
            <p className="hint">크레딧 없이 {Math.max(0, left)}번 더 고칠 수 있어요. 글자 하나는 아래 미리보기에서 눌러 바로 고치는 게 빨라요.</p>
            <label>색조합 · {PALETTES[d.palette].name}</label>
            <form className="swatches">
              {PALETTE_IDS.map((k) => (
                <button key={k} formAction={paletteAction.bind(null, p.id, k)} aria-pressed={k === d.palette}
                  title={`${PALETTES[k].name} (${PALETTES[k].fit})`} aria-label={PALETTES[k].name}
                  style={{ background: `linear-gradient(135deg, ${PALETTES[k].bg} 50%, ${PALETTES[k].main} 50%)` }} />
              ))}
            </form>
            <label>제목 글꼴 · {FONTS[d.font ?? "basic"].name}</label>
            <form className="swatches fonts">
              {FONT_IDS.map((k) => (
                <button key={k} formAction={fontAction.bind(null, p.id, k)} aria-pressed={k === (d.font ?? "basic")}
                  title={`${FONTS[k].name} (${FONTS[k].fit})`} aria-label={FONTS[k].name}
                  style={{ fontFamily: FONTS[k].family, fontWeight: FONTS[k].weight }}>가</button>
              ))}
            </form>
            {hidden.length > 0 && (
              <>
                <label>숨긴 섹션</label>
                <form className="chips">
                  {hidden.map((b) => (
                    <button key={b} className="btn sm" formAction={blockAction.bind(null, p.id, b, "show", [])}>{BLOCKS[b]} 다시 보이기</button>
                  ))}
                </form>
              </>
            )}
            <form action={referenceAction.bind(null, p.id)} className="inline" style={{ marginTop: 12 }}>
              <input name="reference" type="file" accept="image/jpeg,image/png,image/webp" aria-label="레퍼런스 사진" required />
              <button className="btn" disabled={left <= 0}>레퍼런스로 안 하나 더</button>
            </form>
            <p className="hint">마음에 드는 상세페이지 화면 한 장을 올리면 그 색·글꼴·분위기로 안을 하나 더 만들어요(글과 사진은 가져오지 않아요). 고치기 1번으로 세요.</p>
            {!notice && <p className="hint"><Link href="/cs/setup">배송·교환 안내</Link>를 적어 두면 상세페이지 끝에 붙어요.</p>}
          </div>

          {(d.concepts?.length ?? 0) > 1 && (
            <form className="concepts" aria-label="시안 비교">
              {d.concepts!.map((c, i) => (
                <button key={i} formAction={conceptAction.bind(null, p.id, i)} aria-pressed={i === (d.active ?? 0)}>{i + 1}안 · {c.name}</button>
              ))}
            </form>
          )}
          <DetailStudio productId={p.id} fileName={`sellerpick-${p.id.slice(0, 8)}`}>
            <DetailRender d={d} images={p.images} notice={notice} price={p.price_krw} tools={(b, i, shown) => (
              <div className="dp-tools">
                <b>{BLOCKS[b]}</b>
                {i > 0 && <form action={blockAction.bind(null, p.id, b, "up", shown)}><button aria-label="위로">↑</button></form>}
                {i < shown.length - 1 && <form action={blockAction.bind(null, p.id, b, "down", shown)}><button aria-label="아래로">↓</button></form>}
                {b !== "hero" && <form action={blockAction.bind(null, p.id, b, "hide", shown)}><button>숨기기</button></form>}
              </div>
            )} />
          </DetailStudio>
          <div className="notice"><I name="sparkle" /><span>첫 화면은 <b>{d.hook.structure}</b> 방식으로 열었어요. {d.hook.why}</span></div>
        </>
      )}

      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>상품·테무 등록 정보</summary>
        <form action={saveProductAction.bind(null, p.id)}>
          {p.source_url && <p className="sub small" style={{ marginTop: 12 }}>원본: <a href={p.source_url} target="_blank" rel="noreferrer">{new URL(p.source_url).hostname}</a></p>}
          <ProductFields p={p} suppliers={suppliers} />
          <p className="hint">예상 마진 {won(margin)} (테무 수수료·택배비 빼기 전)</p>
          {d && (
            <>
              <label htmlFor="goodsName">테무 상품명</label>
              <input id="goodsName" name="goodsName" defaultValue={d.goodsName} maxLength={500} />
              <label htmlFor="bulletPoints">테무 핵심 포인트 (한 줄에 하나, 최대 5개)</label>
              <textarea id="bulletPoints" name="bulletPoints" defaultValue={d.bulletPoints.join("\n")} />
              <label htmlFor="description">테무 상품 설명</label>
              <textarea id="description" name="description" defaultValue={d.description} maxLength={2000} style={{ minHeight: 160 }} />
              <label>검색 키워드</label>
              <div className="chips">{d.searchKeywords.map((k) => <span key={k}>{k}</span>)}</div>
            </>
          )}
          <div className="actions"><button className="btn">저장</button></div>
        </form>
      </details>

      {d && !legacy && (
        <form action={generateAction.bind(null, p.id)} className="actions" style={{ justifyContent: "center" }}>
          <button className="btn link" disabled={p.status === "uploading"}>처음부터 다시 만들기 · 크레딧 {CREDIT_COST.detailPage}</button>
        </form>
      )}
    </>
  );
}
