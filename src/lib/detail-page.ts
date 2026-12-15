import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { FONT_IDS, FONTS, PALETTE_IDS, PALETTES, type BlockId } from "./detail-design";
import { checkDetail, issueNotes } from "./detail-check";
import { SHOT_RECIPE_IDS, SHOT_RECIPES } from "./staging";
import { isPhotoPath, photoData } from "./photos";

export const PRODUCT_TYPES = {
  resell: "브랜드 재판매", baby: "유아용품", pet: "반려동물", beauty: "화장품", supplement: "건강기능식품", fresh: "신선식품",
  processed: "가공식품", bedding: "침구", apparel: "의류", shoes: "신발", appliance: "가전", furniture: "가구", kitchen: "주방용품",
  general: "그 밖의 상품",
} as const;

// 첫 화면을 여는 다섯 가지 방법.
export const HOOKS = {
  "내 답 먼저": "고객이 제일 먼저 물을 질문에 첫 줄에서 답한다",
  "진짜 확인": "고객이 의심하는 점을 먼저 확인시켜 준다",
  "장면 약속": "쓰고 난 뒤의 장면을 보여 준다",
  "숫자 하나": "원본에 있는 숫자 하나를 크게 보여 준다",
  "근거 먼저": "원료·만드는 법 같은 근거로 시작한다",
} as const;

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const Img = z.number().int().nullable().describe("붙일 원본 이미지 번호(0부터), 없으면 null");

export const PHOTO_KINDS = ["누끼", "현장", "구성", "라벨", "단면", "사용", "기타"] as const;

export const DetailPage = z.object({
  photos: z.array(z.object({
    index: z.number().int(),
    kind: z.enum(PHOTO_KINDS).describe("누끼(흰 배경 상품만), 현장(밭·농장·매장), 구성(받는 것 전부), 라벨(포장 글자·성분표), 단면(자른 속), 사용(먹는·쓰는 장면)"),
    shows: z.string().describe("무엇이 보이는지 한 줄: 상품·색·모양·개수, 크기를 짐작할 단서"),
    text: z.string().nullable().describe("사진에 찍힌 글자 그대로(포장·라벨·성분표·스티커). 없거나 읽기 어려우면 null, 짐작해서 채우지 않는다"),
  })).describe("가장 먼저 채운다: 첨부 사진마다 한 줄. 사진이 없으면 빈 배열"),
  productType: z.enum(keys(PRODUCT_TYPES)),
  palette: z.enum(PALETTE_IDS).describe("상품 사진의 대표색에 가장 가까운 색조합"),
  font: z.enum(FONT_IDS).describe("제목 글꼴: 상품 주제에 맞는 것"),
  hook: z.object({
    structure: z.enum(keys(HOOKS)),
    why: z.string().describe("이 구조를 고른 이유 한 줄 (셀러에게 보여 줌)"),
  }),
  hero: z.object({
    label: z.string().describe("맨 위 작은 알약 문구: 상품 이름이나 어디서 온 상품인지 (15자 안팎)"),
    kicker: z.string().nullable().describe("큰 줄 바로 위 머리말: 살 사람의 마음을 여는 짧은 구절 10~15자 (예: '첫 알부터 달아야 하니까'). 없으면 null"),
    headline: z.string().describe("첫 화면 큰 줄: 가장 센 강점 + 무슨 상품인지가 한 번에 보이는 광고 문구. 20자 안팎, 줄바꿈은 \\n 한 번까지"),
    emphasis: z.string().nullable().describe("큰 줄 안에서 색으로 강조할 낱말 하나(큰 줄에 그대로 들어 있는 글자). 없으면 null"),
    sub: z.string().describe("큰 줄 아래 작게: 제품명 · 핵심 사양"),
    chips: z.array(z.string()).describe("원본에서 확인되는 짧은 특징 2~3개, 각 10자 안팎"),
    imageIndex: Img.describe("첫 화면 사진: 흰 배경 누끼컷보다 실제 현장(밭·농장·쓰는 장면)에서 찍은 사진"),
  }),
  forWhom: z.array(z.string()).describe("이런 분께 추천해요: 고객이 실제로 겪는 상황 3줄"),
  points: z.array(z.object({
    kicker: z.string().nullable().describe("제목 위 작은 줄: 근거를 담은 꾸밈 구절 10~15자 (예: '마블링과 육질이 피어낸'). 없으면 null"),
    title: z.string().describe("큰 제목: 명사로 끝나는 10자 안팎, 고객이 알아듣는 말 (예: '갈비의 꽃, 6~8번대 갈비')"),
    emphasis: z.string().nullable().describe("제목 안에서 색으로 강조할 낱말 하나(제목에 그대로 들어 있는 글자). 없으면 null"),
    body: z.string().describe("그 근거 한 줄"),
    imageIndex: Img,
  })).describe("POINT 3개 (2~4개)"),
  scenes: z.array(z.object({
    fact: z.string().describe("원본에 있는 숫자·사양 그대로 (예: 150g)"),
    scene: z.string().describe("손에 잡히는 장면 (예: 귤 하나 크기)"),
  })).describe("숫자를 생활 장면으로 2~3개. 원본에 숫자가 없으면 빈 배열"),
  highlight: z.object({
    big: z.string().describe("크게 보여 줄 주인공 하나: 짧은 숫자나 말"),
    label: z.string(),
    body: z.string().describe("왜 중요한지 한 줄"),
  }).nullable(),
  compare: z.object({
    other: z.string().describe("비교 대상: '일반 ○○'처럼 이름 없이"),
    rows: z.array(z.object({ label: z.string(), other: z.string(), ours: z.string() })),
  }).nullable().describe("원본으로 확인되는 차이가 2개 이상일 때만, 아니면 null"),
  inBox: z.array(z.string()).describe("받는 구성품, 원본 그대로. 모르면 빈 배열"),
  inBoxImageIndex: Img,
  howto: z.array(z.string()).describe("쓰는 순서 2~4단계. 원본에 없으면 빈 배열"),
  spec: z.array(z.object({ label: z.string(), value: z.string() })).describe("상품 정보 표: 원본에 있는 것만"),
  faq: z.array(z.object({ q: z.string(), a: z.string() })).describe("살까 말까 할 때 묻는 질문 2~3개, 원본으로 답할 수 있는 것만"),
  goodsName: z.string().describe("테무 상품명: 검색어를 앞에, 과장·특수문자 없이 60자 안팎"),
  bulletPoints: z.array(z.string()).describe("테무 핵심 포인트 3~5개, 각 200자 이내"),
  description: z.string().describe("테무 상품 설명 본문, 2000자 이내 일반 글"),
  searchKeywords: z.array(z.string()).describe("고객이 검색할 만한 키워드 5~10개"),
  shots: z.array(z.object({
    block: z.enum(["hero", "points", "scenes", "highlight", "inBox", "howto"]).describe("이 사진이 들어갈 섹션"),
    index: z.number().int().nullable().describe("points면 몇 번째 POINT인지(0부터), 아니면 null"),
    recipe: z.enum(SHOT_RECIPE_IDS),
    subject: z.string().describe("영어 한 줄: 상품을 원본 사실대로 묘사 (색·모양·담긴 모습). 브랜드·글자 없이"),
    props: z.string().describe("영어로 소품 2~3개, 상품과 어울리고 원본과 어긋나지 않는 것"),
  })).describe("Higgsfield로 만들 연출 컷 3~5장. 셀러 사진이 이미 그 장면을 보여 주는 섹션은 빼고, 원본 사진이 없으면 빈 배열"),
  checkBeforeUpload: z.array(z.string()).describe("셀러가 올리기 전에 확인할 것. 없으면 빈 배열"),
});
export type DetailPage = z.infer<typeof DetailPage>;
/** 저장되는 상세페이지: AI가 만든 내용 + 셀러가 정한 섹션 순서(숨긴 섹션은 빠짐). */
export type Detail = DetailPage & { order?: BlockId[] };

const SYSTEM = `너는 한국 쇼핑몰 상세페이지를 기획하는 디자이너다. 위탁판매 셀러가 넘긴 공급사 상품 정보로 테무 한국 고객용 상세페이지를 짠다. 예쁘게 꾸미기 전에 고객 질문에 먼저 답한다.

짜는 법
- 살 사람 한 명을 먼저 정한다. 셀러가 적은 한 줄이 있으면 그 사람을 따른다.
- 첫 화면 큰 줄(hero.headline)은 이 상품을 확실하게 알리는 광고 문구다. 원본에서 가장 센 강점 하나(숫자·산지·원료·만드는 법)와 무슨 상품인지(예: 서귀포 감귤)가 한 번에 보이게 쓴다. 말장난, 번역투, 동작을 늘어놓는 문장(예: "까 보기 전에 단맛부터 재 봤어요")은 쓰지 않는다. 소리 내 읽었을 때 광고 카피처럼 자연스러워야 한다. 살 사람의 고민·장면은 hero.label과 forWhom에서 다루고, 사양은 hero.sub에 작게.
- 첫 화면 사진(hero.imageIndex)은 실제 현장에서 찍은 사진을 고른다: 신선식품은 밭·농장·수확 장면, 그 밖엔 쓰는 장면. 흰 배경 누끼컷은 POINT나 받는 구성에 쓴다. 현장 사진이 없으면 checkBeforeUpload에 "첫 화면에 쓸 현장 사진(농장·쓰는 장면)을 넣으면 더 좋아요"라고 적는다.
- 첫 화면 여는 법을 하나 고르고(hook.structure) 이유를 한 줄 남긴다: ${Object.entries(HOOKS).map(([k, v]) => `${k}(${v})`).join(" / ")}
- 제목은 두 단계로 읽히게 쓴다: 작은 첫 줄(hero.label, POINT 번호)이 상황을 열고, 큰 줄이 답한다. 큰 줄에서 가장 센 낱말 하나만 emphasis로 고른다(예: "당도 보장 캠벨포도"에서 "당도 보장"). 한 제목에 강조는 하나뿐이고, 꾸밈말이 아니라 강점 자체를 고른다.
- 장점은 스펙 말(쿨링, 저자극) 대신 고객이 실제로 하는 말(바르자마자 시원해요)로. POINT는 제목 한 줄 + 근거 한 줄.
- 숫자는 손에 잡히는 장면으로 바꾼다(150g → 귤 하나 크기). 원본에 있는 숫자만 쓴다.
- 특징이 여럿이면 주인공 하나만 크게(highlight).
- 비교표는 원본으로 확인되는 차이가 두 개 이상일 때만. 상대는 '일반 ○○'처럼 이름 없이.
- 받는 구성은 원본에 있는 그대로 빠짐없이.
- 마지막엔 망설임을 푼다: 살까 말까 할 때 묻는 질문(faq)에 원본 근거로만 답한다. 배송·교환·환불 안내는 셀러 설정에서 따로 붙이니 쓰지 않는다.
- 섹션 제목은 세 단으로 쓴다: 작은 머리말(points.kicker, 근거를 담은 꾸밈 구절) → 큰 제목(명사로 끝나는 10자 안팎) → 설명 한두 줄(body). 잘 팔리는 상세페이지 제목의 4분의 3이 명사로 끝나고, 절반은 위에 작은 머리말이 붙는다.
- 첫 화면에 무슨 상품인지(상품 이름이나 종류)가 보이고, hero.chips로 짧은 특징 3개를 둔다.
- 식품은 맛·식감과 즐기는 법을 꼭 다룬다. 신선식품·고기는 신선하게 오는 방법(포장·배송 속도)을 원본에 있으면 앞쪽 POINT로 올린다.
- 고객을 붙잡는 장치는 원본 근거가 있을 때 하나씩만 쓴다: 흔한 오해를 묻고 답하기("~ 다 같다고 생각하셨나요?"), 불편 끊기("~은 이제 그만"), 생활 단위로 바꾼 숫자("한 송이에 ~알"), 이어 온 햇수("~년째"), 남다른 이유를 묻고 POINT로 답하기, 넣지 않은 것 묶음("3無").
- 연출 컷(shots)은 셀러 사진만으로 부족한 섹션에 3~5장 계획한다. 첫 화면은 밝은 색조합이면 heroBright, 어두운 색조합이면 heroDark. 식품 POINT는 맛이면 cutMacro, 산지면 origin, 신선이면 fresh. 즐기는 법은 table·handHeld, 선물 구성은 gift. 사진에 글자를 넣지 않고, 원본에 없는 구성·크기·색을 만들지 않는다. 컷 종류: ${Object.entries(SHOT_RECIPES).map(([k, v]) => `${k}(${v.name})`).join(", ")}
- 사진 번호(imageIndex)는 그 섹션 내용이 실제로 보이는 사진만 고른다. 같은 사진을 여러 번 쓰지 않는다.

사진 몇 장과 짧은 설명뿐일 때
- 글을 쓰기 전에 사진부터 읽는다(photos). 사진에 찍힌 글자(포장·라벨·성분표)는 설명과 같은 원본이다. 상품명·산지·중량·구성은 라벨과 포장에서 먼저 찾는다.
- 사진 종류로 자리를 정한다: 현장·사용은 첫 화면, 단면은 맛·질감 POINT, 누끼는 POINT, 구성은 받는 구성, 라벨은 상품 정보 표.
- 상품 종류에 대해 널리 알려진 상식(품종 특성, 제철, 먹는 법·쓰는 법, 씻는 법, 보관법)은 써도 된다. 이 상품만의 숫자·산지·등급·인증·약속은 설명이나 사진 글자에 있을 때만 쓴다.
- 모자란 섹션은 비운다(빈 배열·null). 지어내서 채우지 않는다. 대신 checkBeforeUpload에 무엇을 적으면 페이지가 나아지는지 하나씩 구체적으로 쓴다(예: "중량을 적어 주세요(예: 2kg). 숫자 섹션이 생겨요"). 5개까지, 중요한 것부터.
- 상품명이 대충이거나 설명 첫머리뿐이면 사진과 설명으로 무슨 상품인지 정해 goodsName과 hero.sub에 쓴다.
- 셀러 사진이 3장 이하이거나 누끼뿐이면 연출 컷(shots)으로 첫 화면과 맛·즐기는 법 POINT를 채운다. 연출 컷은 셀러 사진을 기준으로 만들어지니 subject는 photos에서 읽은 실제 모습대로 쓴다.

지키는 것
- 원본(설명과 사진에 찍힌 글자)에 있는 사실만 쓴다. 원본에 없는 숫자·인증·효능·순위·정품/보증 약속은 만들지 않는다. 필요한데 없으면 checkBeforeUpload에 적는다.
- 후기는 만들지 않는다.
- 공급사 문구를 베끼지 말고 새로 쓴다. 다른 브랜드 이름·상표를 쓰지 않는다.
- 해요체, 짧은 문장. 이모지와 과장(최고, 완벽, 압도적 등)은 쓰지 않는다.
- 상품 종류(productType)별로 checkBeforeUpload에 챙길 것: 유아용품은 KC 인증번호·사용 연령, 반려동물은 급여 대상·성분, 화장품은 기능성 표현(미백·주름·자외선)은 심사받은 것만이고 치료·재생 같은 의약품 표현 금지, 건강기능식품은 질병 예방·치료 표현 금지와 기능성 문구 원본 그대로, 신선식품은 원산지·보관법, 가공식품은 원재료·알레르기·소비기한, 침구·의류는 소재·세탁법·사이즈표, 신발은 mm 사이즈·발볼, 가전은 KC 전기·전파 인증과 정격 전압, 가구는 크기·조립 여부, 주방용품은 식품용 표시·소재, 브랜드 재판매는 정품 증빙.
- 색조합(palette)은 상품 사진의 대표색에 가장 가까운 것. 과일·채소·신선식품은 밝은 바탕에 진한 과일 색 글자가 기본이다(자색 과일이면 lilac). 어두운 색조합(grape, char)은 사진 자체가 어둡고 진한 연출 컷(검은 배경 과일 선물, 뚝배기 국물, 고기)일 때만 고른다: ${Object.entries(PALETTES).map(([k, v]) => `${k}=${v.name}(${v.fit})`).join(", ")}
- 제목 글꼴(font)은 상품 주제에 맞춘다(첫 줄·소제목·큰 숫자에만 쓰인다): ${Object.entries(FONTS).map(([k, v]) => `${k}=${v.name}(${v.fit})`).join(", ")}
- 테무 칸: goodsName은 검색어를 앞에, bulletPoints는 3~5개, description은 2000자 이내 일반 글.`;

export type GenerateInput = { title: string; priceKrw: number | null; pitch: string; text: string; images: string[] };

const client = new Anthropic();

const sourceOf = (p: GenerateInput) => [p.title, p.priceKrw ? `${p.priceKrw}원` : "", p.pitch, p.text].join("\n");
/** 검사 기준: 셀러가 준 글 + AI가 사진에서 읽은 글자. */
export const sourceWithPhotos = (source: string, d: Pick<DetailPage, "photos">) =>
  [source, ...(d.photos ?? []).map((x) => x.text ?? "")].join("\n");

const AI_IMAGES = 8;
// 우리가 저장한 사진은 바깥에서 못 열 수도 있어(로컬·APP_URL 없음) 바이트로 보낸다.
async function imageBlock(u: string) {
  const data = isPhotoPath(u) ? await photoData(u) : null;
  return data
    ? { type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: data.toString("base64") } }
    : { type: "image" as const, source: { type: "url" as const, url: u } };
}

async function ask(p: GenerateInput, task: string, effort: "low" | "medium", withImages = true): Promise<DetailPage> {
  const images = withImages ? p.images.slice(0, AI_IMAGES) : [];
  const info = [
    `상품명(공급사): ${p.title}`,
    p.priceKrw ? `판매가: ${p.priceKrw.toLocaleString("ko-KR")}원` : "",
    p.pitch ? `셀러가 적은 한 줄(누구에게 팔고 싶은지): ${p.pitch}` : "",
    `공급사 설명:\n${p.text || "(없음)"}`,
    images.length ? `첨부 이미지 ${images.length}장 (번호 0~${images.length - 1})` : "이미지 없음",
    task,
  ].filter(Boolean).join("\n\n");
  try {
    const res = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort, format: betaZodOutputFormat(DetailPage) },
      system: SYSTEM,
      messages: [{
        role: "user",
        content: [
          ...(await Promise.all(images.map(imageBlock))),
          { type: "text" as const, text: info },
        ],
      }],
    });
    if (res.stop_reason === "refusal") throw new Error("이 상품은 상세페이지를 만들 수 없어요");
    if (!res.parsed_output) throw new Error("상세페이지 생성 결과를 읽지 못했어요");
    return res.parsed_output;
  } catch (e) {
    // 공급사 이미지 서버가 외부 접근을 막으면 이미지 없이 한 번 더 만든다.
    if (withImages && images.length && e instanceof Anthropic.BadRequestError) return ask(p, task, effort, false);
    if (e instanceof Anthropic.AuthenticationError || (e instanceof Error && /apiKey|authToken/.test(e.message)))
      throw new Error("AI 연결 설정이 아직 안 돼 있어요. 운영자에게 알려 주세요.");
    throw e;
  }
}

const reviseTask = (current: DetailPage, instruction: string) =>
  `지금 상세페이지(JSON):\n${JSON.stringify(current)}\n\n고칠 것: ${instruction}\n고칠 것만 바꾸고 나머지는 그대로 둔다. 지키는 것은 그대로 지킨다.`;

/** 근거 없는 표현이 남았으면 한 번만 스스로 고치고, 그래도 남은 건 셀러 확인 목록에 올린다. */
async function checked(p: GenerateInput, d: DetailPage): Promise<DetailPage> {
  let issues = checkDetail(d, sourceWithPhotos(sourceOf(p), d));
  if (issues.length) {
    const list = issues.map((i) => `- ${i.path}: "${i.text}" (${i.why})`).join("\n");
    d = await ask(p, reviseTask(d, `아래 표현은 원본에 근거가 없거나 과장이에요. 빼거나 원본에 있는 말로 바꿔 주세요.\n${list}`), "low");
    issues = checkDetail(d, sourceWithPhotos(sourceOf(p), d));
  }
  return { ...d, checkBeforeUpload: [...new Set([...d.checkBeforeUpload, ...issueNotes(issues)])] };
}

export async function generateDetailPage(p: GenerateInput): Promise<DetailPage> {
  return checked(p, await ask(p, "위 상품으로 상세페이지를 짜 주세요.", "medium"));
}

/** 셀러가 말로 고쳐 달라고 한 것을 반영한다. 섹션 순서는 셀러가 정한 그대로 둔다. */
export async function reviseDetailPage(p: GenerateInput, current: Detail, instruction: string): Promise<Detail> {
  const { order, ...d } = current;
  const next = await checked(p, await ask(p, reviseTask({ ...d, checkBeforeUpload: d.checkBeforeUpload.filter((c) => !c.startsWith("근거 확인:")) }, instruction), "low"));
  return order ? { ...next, order } : next;
}

// 지금 화면에 사진 자리가 있는 섹션. scenes·highlight·howto 컷은 화면에 자리가 생기면 연다.
export const SHOT_PLACES = ["hero", "points", "inBox"] as const;
export type PlannedShot = DetailPage["shots"][number];

/** 만든 연출 컷(사진 번호 i)을 계획한 섹션에 걸고, 계획 목록에서 뺀다. */
export function placeShot(d: Detail, s: PlannedShot, i: number): Detail {
  const key = JSON.stringify(s);
  const next: Detail = { ...d, shots: d.shots.filter((x) => JSON.stringify(x) !== key) };
  if (s.block === "hero") return { ...next, hero: { ...d.hero, imageIndex: i } };
  if (s.block === "inBox") return { ...next, inBoxImageIndex: i };
  if (s.block === "points") {
    const k = s.index != null && d.points[s.index] ? s.index : d.points.findIndex((pt) => pt.imageIndex == null);
    if (k >= 0) return { ...next, points: d.points.map((pt, j) => (j === k ? { ...pt, imageIndex: i } : pt)) };
  }
  return next;
}
