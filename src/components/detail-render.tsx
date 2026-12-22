import type { CSSProperties, ReactNode } from "react";
import type { Detail } from "@/lib/detail-page";
import { fontVars, paletteVars, shownBlocks, splitEmphasis, type BlockId } from "@/lib/detail-design";

export type Notice = { shipping: string; returns: string } | null;

// 공급사 이미지는 같은 주소(우리 서버)를 거쳐 보여 줘야 이미지로 내려받을 때 막히지 않는다.
// 셀러가 올린 사진(/api/photo/...)은 이미 우리 주소다.
const imgSrc = (images: string[], i: number | null) =>
  i != null && images[i] ? (images[i].startsWith("/") ? images[i] : `/api/img?u=${encodeURIComponent(images[i])}`) : null;

/** 강조 낱말 하나만 색을 바꿔 그린다(크몽 에이전시 상세페이지 공통 문법). */
function Em({ text, word }: { text: string; word?: string | null }) {
  const parts = splitEmphasis(text, word);
  return parts ? <>{parts[0]}<em className="dp-em">{parts[1]}</em>{parts[2]}</> : <>{text}</>;
}

/** 860px 폭 상세페이지. 글자마다 data-path가 있어서 화면에서 눌러 바로 고칠 수 있다. */
export function DetailRender({ d, images, notice, price, tools }: {
  d: Detail; images: string[]; notice: Notice; price?: number | null; tools?: (b: BlockId, i: number, shown: BlockId[]) => ReactNode;
}) {
  const img = (i: number | null, cls = "dp-img") => {
    const src = imgSrc(images, i);
    return src ? <img className={cls} src={src} alt="" /> : null;
  };
  const shown = shownBlocks(d, !!notice);
  // 레퍼런스 안의 큰 영문 제목(섹션 맨 위)
  const en = (b: BlockId, i: number | null = null) => {
    const t = d.en?.find((x) => x.block === b && (x.index ?? null) === i)?.text;
    return t ? <p className="dp-en">{t}</p> : null;
  };

  const body: Record<BlockId, () => ReactNode> = {
    hero: () => (
      <section className="dp-hero">
        <div className="dp-band">
          {en("hero")}
          <span className="dp-pill" data-path="hero.label">{d.hero.label}</span>
          {d.hero.kicker && <p className="dp-kicker" data-path="hero.kicker">{d.hero.kicker}</p>}
          <h2 data-path="hero.headline"><Em text={d.hero.headline} word={d.hero.emphasis} /></h2>
          <p className="dp-sub" data-path="hero.sub">{d.hero.sub}</p>
          {d.hero.chips.length > 0 && (
            <div className="dp-chips">{d.hero.chips.map((c, i) => <span key={i} data-path={`hero.chips.${i}`}>{c}</span>)}</div>
          )}
        </div>
        <div className="dp-hero-photo">
          {img(d.hero.imageIndex, "dp-hero-img")}
          {price ? <b className="dp-badge">{price.toLocaleString("ko-KR")}<small>원</small></b> : null}
        </div>
      </section>
    ),
    forWhom: () => (
      <section>
        {en("forWhom")}
        <p className="dp-eye">이런 분께 추천해요</p>
        <h3>혹시 이런 적 있나요?</h3>
        <ul className="dp-checks dp-card">
          {d.forWhom.map((t, i) => <li key={i}><i /><span data-path={`forWhom.${i}`}>{t}</span></li>)}
        </ul>
      </section>
    ),
    myth: () => d.myth && (
      <section className="dp-myth">
        {en("myth")}
        <h3 data-path="myth.q">{d.myth.q}</h3>
        <div className="dp-mx">
          <div className="dp-card no"><i>✕</i><span data-path="myth.wrong">{d.myth.wrong}</span></div>
          <div className="dp-card yes"><i>✓</i><span data-path="myth.right">{d.myth.right}</span></div>
        </div>
      </section>
    ),
    points: () => (
      <section className="dp-points">
        {d.points.map((pt, i) => (
          <div className="dp-pt" key={i}>
            {en("points", i)}
            <p className="dp-tab">POINT {String(i + 1).padStart(2, "0")}</p>
            {pt.kicker && <p className="dp-kicker" data-path={`points.${i}.kicker`}>{pt.kicker}</p>}
            <h3 data-path={`points.${i}.title`}><Em text={pt.title} word={pt.emphasis} /></h3>
            <p className="dp-body" data-path={`points.${i}.body`}>{pt.body}</p>
            {img(pt.imageIndex, i === 0 ? "dp-img dp-arch" : "dp-img")}
          </div>
        ))}
      </section>
    ),
    scenes: () => (
      <section>
        {en("scenes")}
        <p className="dp-eye">숫자로 보면</p>
        <h3>이만큼이에요</h3>
        <div className="dp-scenes">
          {d.scenes.map((s, i) => (
            <div className="dp-card dp-scene" key={i}>
              <b data-path={`scenes.${i}.fact`}>{s.fact}</b><span className="dp-eq">=</span><span data-path={`scenes.${i}.scene`}>{s.scene}</span>
            </div>
          ))}
        </div>
      </section>
    ),
    highlight: () => d.highlight && (
      <section className="dp-hl">
        {en("highlight")}
        <p className="dp-eye" data-path="highlight.label">{d.highlight.label}</p>
        <b className="dp-big" data-path="highlight.big">{d.highlight.big}</b>
        <p className="dp-body" data-path="highlight.body">{d.highlight.body}</p>
      </section>
    ),
    compare: () => d.compare && (
      <section>
        {en("compare")}
        <p className="dp-eye">한눈에 비교</p>
        <h3>나란히 놓고 보면</h3>
        <table className="dp-table">
          <thead><tr><th /><th data-path="compare.other">{d.compare.other}</th><th className="ours">이 상품</th></tr></thead>
          <tbody>
            {d.compare.rows.map((r, i) => (
              <tr key={i}>
                <th data-path={`compare.rows.${i}.label`}>{r.label}</th>
                <td data-path={`compare.rows.${i}.other`}>{r.other}</td>
                <td className="ours" data-path={`compare.rows.${i}.ours`}>{r.ours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    ),
    inBox: () => (
      <section>
        {en("inBox")}
        <p className="dp-eye">받으시는 구성</p>
        <h3>이렇게 받아요</h3>
        {img(d.inBoxImageIndex)}
        <ul className="dp-box dp-card">{d.inBox.map((t, i) => <li key={i} data-path={`inBox.${i}`}>{t}</li>)}</ul>
      </section>
    ),
    howto: () => (
      <section>
        {en("howto")}
        <p className="dp-eye">{["fresh", "processed"].includes(d.productType) ? "즐기는 법" : "쓰는 법"}</p>
        <h3>이렇게 {["fresh", "processed"].includes(d.productType) ? "즐겨요" : "써요"}</h3>
        {d.howtoImages?.some((x) => imgSrc(images, x)) ? (
          // 단계 사진이 있으면 STEP 카드(사진 위, 글 아래)
          <ol className="dp-stepcards">
            {d.howto.map((t, i) => (
              <li key={i}>
                {img(d.howtoImages?.[i] ?? null, "dp-step-img") ?? <div className="dp-step-img" />}
                <p><b>STEP {i + 1}</b><span data-path={`howto.${i}`}>{t}</span></p>
              </li>
            ))}
          </ol>
        ) : (
          <ol className="dp-steps">{d.howto.map((t, i) => <li key={i}><i>{i + 1}</i><span data-path={`howto.${i}`}>{t}</span></li>)}</ol>
        )}
      </section>
    ),
    spec: () => (
      <section>
        {en("spec")}
        <p className="dp-eye">상품 정보</p>
        <table className="dp-spec dp-card">
          <tbody>
            {d.spec.map((r, i) => (
              <tr key={i}><th data-path={`spec.${i}.label`}>{r.label}</th><td data-path={`spec.${i}.value`}>{r.value}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
    ),
    faq: () => (
      <section>
        {en("faq")}
        <p className="dp-eye">자주 묻는 질문</p>
        <h3>궁금한 점을 모았어요</h3>
        <div className="dp-faq">
          {d.faq.map((f, i) => (
            <div key={i}>
              <p className="q"><i>Q</i><span data-path={`faq.${i}.q`}>{f.q}</span></p>
              <p className="a dp-card"><i>A</i><span data-path={`faq.${i}.a`}>{f.a}</span></p>
            </div>
          ))}
        </div>
      </section>
    ),
    notice: () => notice && (
      <section>
        <p className="dp-eye">구매 전에 확인해 주세요</p>
        <h3>배송·교환 안내</h3>
        <div className="dp-card dp-notice"><b>배송</b><p>{notice.shipping}</p></div>
        <div className="dp-card dp-notice"><b>교환·반품</b><p>{notice.returns}</p></div>
      </section>
    ),
  };

  return (
    <div className="dp" style={{ ...paletteVars(d.palette, d.colors), ...fontVars(d.font) } as CSSProperties}>
      {shown.map((b, i) => (
        <div className="dp-block" id={`b-${b}`} key={b}>
          {tools?.(b, i, shown)}
          {body[b]()}
        </div>
      ))}
    </div>
  );
}
