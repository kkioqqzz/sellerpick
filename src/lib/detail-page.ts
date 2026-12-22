import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { BLOCK_IDS, FONT_IDS, FONTS, PALETTE_IDS, PALETTES, type BlockId, type FontId, type PaletteId } from "./detail-design";
import { TYPE_RULES, checkDetail, issueNotes } from "./detail-check";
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
    stamped: z.boolean().describe("다른 가게 이름·워터마크·로고가 박혔거나, 큰 글자가 박힌 상세페이지 캡처(통이미지)면 true. 이런 사진은 상세에 쓰지 않는다"),
  })).describe("가장 먼저 채운다: 첨부 사진마다 한 줄. 사진이 없으면 빈 배열"),
  conflicts: z.array(z.object({
    what: z.string().describe("무엇이 어긋나는지 (예: 성분 함량 순서)"),
    a: z.string().describe("한쪽 원본에 적힌 것과 그 출처 (예: 전성분표: 티트리 먼저)"),
    b: z.string().describe("다른 쪽 원본에 적힌 것과 그 출처 (예: 설명 Point 1: 병풀 먼저)"),
  })).describe("원본 자료끼리 서로 어긋나는 곳(설명·사진 글자·성분표·사양표 사이의 숫자·순서·구성 차이). 어긋난 사실은 상세에 쓰지 않는다. 없으면 빈 배열"),
  productType: z.enum(keys(PRODUCT_TYPES)),
  concept: z.string().describe("이 안의 이름 6~10자 (예: 물빠짐 해결형)"),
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
  myth: z.object({
    q: z.string().describe("흔한 오해를 묻는 큰 줄 (예: '포도는 다 같다고 생각하셨나요?')"),
    wrong: z.string().describe("흔히 하는 생각 한 줄"),
    right: z.string().describe("원본 근거로 바로잡은 한 줄"),
  }).nullable().describe("오해 바로잡기 카드: 고객이 흔히 오해하는 점을 원본 근거로 바로잡을 수 있을 때만. 아니면 null"),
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
  howto: z.array(z.string()).describe("쓰는 순서·즐기는 법 2~4단계. 원본에 없으면 빈 배열"),
  howtoImages: z.array(Img).describe("howto 단계마다 그 장면이 보이는 사진 번호(같은 길이), 없으면 null"),
  spec: z.array(z.object({ label: z.string(), value: z.string() })).describe("상품 정보 표: 원본에 있는 것만"),
  faq: z.array(z.object({ q: z.string(), a: z.string() })).describe("살까 말까 할 때 묻는 질문 2~3개, 원본으로 답할 수 있는 것만"),
  goodsName: z.string().describe("테무 상품명: 검색어를 앞에, 과장·특수문자 없이 60자 안팎"),
  bulletPoints: z.array(z.string()).describe("테무 핵심 포인트 3~5개, 각 200자 이내"),
  description: z.string().describe("테무 상품 설명 본문, 2000자 이내 일반 글"),
  searchKeywords: z.array(z.string()).describe("고객이 검색할 만한 키워드 5~10개"),
  shots: z.array(z.object({
    block: z.enum(["hero", "points", "scenes", "highlight", "inBox", "howto"]).describe("이 사진이 들어갈 섹션"),
    index: z.number().int().nullable().describe("points·howto면 몇 번째인지(0부터), 아니면 null"),
    recipe: z.enum(SHOT_RECIPE_IDS),
    subject: z.string().describe("영어 한 줄: 상품을 원본 사실대로 묘사 (색·모양·담긴 모습). 브랜드·글자 없이"),
    props: z.string().describe("영어로 소품 2~3개, 상품과 어울리고 원본과 어긋나지 않는 것"),
  })).describe("Higgsfield로 만들 연출 컷 3~5장. 셀러 사진이 이미 그 장면을 보여 주는 섹션은 빼고, 원본 사진이 없으면 빈 배열"),
  checkBeforeUpload: z.array(z.string()).describe("셀러가 올리기 전에 확인할 것. 없으면 빈 배열"),
  alts: z.array(z.object({
    name: z.string().describe("안 이름 6~10자"),
    hook: z.object({ structure: z.enum(keys(HOOKS)), why: z.string() }),
    hero: z.object({ label: z.string(), kicker: z.string().nullable(), headline: z.string(), emphasis: z.string().nullable() }),
    palette: z.enum(PALETTE_IDS),
    font: z.enum(FONT_IDS),
    order: z.array(z.enum(BLOCK_IDS as [BlockId, ...BlockId[]])).describe("이 안에서 보여 줄 섹션 순서, hero가 맨 앞"),
  })).describe("콘셉트가 다른 다른 안 2개: 같은 사실로 살 사람·첫 화면·색·글꼴·섹션 순서만 바꾼다"),
});
export type DetailPage = z.infer<typeof DetailPage>;

export type Colors = { bg: string; main: string; point: string; ink: string };
/** 섹션 위 큰 영문 제목(레퍼런스가 브랜드 미니멀형일 때). points는 index로 몇 번째인지. */
export type EnTitle = { block: BlockId; index: number | null; text: string };
/** 1·2·3안 하나: 같은 내용에서 첫 화면·색·글꼴·섹션 순서만 다르다. */
export type Concept = {
  name: string; hook: DetailPage["hook"]; hero: Pick<DetailPage["hero"], "label" | "kicker" | "headline" | "emphasis">;
  palette: PaletteId; font: FontId; order?: BlockId[]; colors?: Colors | null; en?: EnTitle[] | null;
};
/** 저장되는 상세페이지: AI가 만든 내용 + 셀러가 정한 섹션 순서(숨긴 섹션은 빠짐) + 안 목록. 예전 것엔 새 칸이 없을 수 있다. */
export type Detail = Omit<DetailPage, "alts" | "concept" | "myth" | "howtoImages" | "conflicts"> & Partial<Pick<DetailPage, "myth" | "howtoImages" | "conflicts">> & {
  order?: BlockId[]; concepts?: Concept[]; active?: number; colors?: Colors | null; en?: EnTitle[] | null;
};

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
- 즐기는 법·쓰는 법(howto)은 단계마다 장면 사진을 붙인다(howtoImages). 맞는 사진이 없으면 그 단계 연출 컷(shots, block howto, index 단계 번호)을 table·handHeld로 계획한다.
- 오해 바로잡기(myth)는 고객이 흔히 오해하는 점이 있고 원본으로 바로잡을 수 있을 때 하나만.

1·2·3안
- 지금 짠 안의 이름을 concept에, 콘셉트가 확실히 다른 안 2개를 alts에 둔다(예: 문제 해결형, 감성 장면형, 실속 구성형, 브랜드 미니멀형). 셀러가 탭으로 나란히 비교한다.
- 세 안은 같은 사실만 쓴다. 살 사람, 첫 화면 여는 법·문구, 색조합, 글꼴, 섹션 순서가 달라야 한다. 문구도 지키는 것을 그대로 지킨다.

원본 자료 다루기
- 다른 가게 이름·워터마크·로고가 박힌 사진, 큰 글자가 박힌 상세 캡처(통이미지)는 photos에 stamped로 표시하고 어느 섹션에도 쓰지 않는다. 그 안의 글자는 원본 자료로 읽는다.
- 원본끼리 어긋나는 곳(설명과 성분표의 함량 순서, 사진 라벨과 설명의 중량, 사양표끼리 다른 크기)은 conflicts에 적고, 그 사실은 상세에 쓰지 않는다.
- 원본 성분표에 있는 것을 "~ 없이", "무첨가"라고 쓰지 않는다.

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
- 업종별로 원본에 있어도 쓰지 않는 말: ${Object.entries(TYPE_RULES).map(([t, rs]) => `${PRODUCT_TYPES[t as keyof typeof PRODUCT_TYPES]}(${rs!.filter((r) => r.ban).flatMap((r) => r.words).join("·") || "없음"})`).join(", ")}. 화장품은 '건조함 케어·촉촉하게·진정 케어'처럼 쓰고, 기능성(미백·주름·자외선)은 원본에 심사 근거가 있을 때만.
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

// 새로 만들기는 Opus 5.5, 고치기·레퍼런스 안은 Haiku 5.5(토큰값 40분의 1). 크레딧 설계가 이 나눔을 전제로 한다(plans.ts).
export const MODEL = { make: "claude-opus-5-5", edit: "claude-haiku-5-5" } as const;
type Model = (typeof MODEL)[keyof typeof MODEL];
// 거절 시 서버 쪽 대체 모델은 Opus·Sonnet만 받는다. Haiku 5.5는 넣지 않는다.
const fallback = (model: Model) => (model === MODEL.make ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {});

async function ask(p: GenerateInput, task: string, effort: "low" | "medium", withImages = true, model: Model = MODEL.make): Promise<DetailPage> {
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
      model,
      max_tokens: 16000,
      ...fallback(model),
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
    if (withImages && images.length && e instanceof Anthropic.BadRequestError) return ask(p, task, effort, false, model);
    if (e instanceof Anthropic.AuthenticationError || (e instanceof Error && /apiKey|authToken/.test(e.message)))
      throw new Error("AI 연결 설정이 아직 안 돼 있어요. 운영자에게 알려 주세요.");
    throw e;
  }
}

const reviseTask = (current: DetailPage, instruction: string) =>
  `지금 상세페이지(JSON):\n${JSON.stringify(current)}\n\n고칠 것: ${instruction}\n고칠 것만 바꾸고 나머지는 그대로 둔다. 지키는 것은 그대로 지킨다.`;

/** 근거 없는 표현이 남았으면 한 번만 스스로 고치고, 그래도 남은 건 셀러 확인 목록에 올린다. */
async function checked(p: GenerateInput, d: DetailPage, model: Model = MODEL.make): Promise<DetailPage> {
  let issues = checkDetail(d, sourceWithPhotos(sourceOf(p), d), d.productType);
  if (issues.length) {
    const list = issues.map((i) => `- ${i.path}: "${i.text}" (${i.why})`).join("\n");
    d = await ask(p, reviseTask(d, `아래 표현은 원본에 근거가 없거나, 과장이거나, 업종상 쓸 수 없어요. 빼거나 원본에 있는 말로 바꿔 주세요.\n${list}`), "low", true, model);
    issues = checkDetail(d, sourceWithPhotos(sourceOf(p), d), d.productType);
  }
  return { ...d, checkBeforeUpload: [...new Set([...d.checkBeforeUpload, ...issueNotes(issues)])] };
}

// 코드가 붙이는 확인 메모. 다시 고칠 때는 지우고 새로 붙인다.
const AUTO_NOTES = ["근거 확인:", "쓸 수 없는 표현:", "원본끼리 달라요:", "워터마크·글자 박힌 사진", "폰에서 "];
const isAutoNote = (c: string) => AUTO_NOTES.some((x) => c.startsWith(x));

// 첫 화면 큰 줄(88px, 폭 748px)은 한 줄에 한글 9자쯤 들어간다. 넘으면 폰에서도 줄이 더 접힌다.
const HEADLINE_LINE = 10;
/** 폰 폭에서 읽기 어려운 곳: 첫 화면 큰 줄이 한 줄에 너무 길거나 3줄이 넘는 것. */
export function phoneNotes(d: Pick<Detail, "hero">): string[] {
  const lines = d.hero.headline.split("\n");
  const long = lines.filter((l) => l.replace(/\s/g, "").length > HEADLINE_LINE);
  if (!long.length && lines.length <= 2) return [];
  return [`폰에서 첫 화면 큰 줄이 3줄 넘게 접혀요("${long[0] ?? lines[2]}"). 한 줄에 9자 안팎, 2줄까지가 잘 읽혀요`];
}

/** 워터마크·글자 박힌 사진을 어느 섹션에도 쓰지 않게 뗀다. */
export function dropStamped<T extends Detail | DetailPage>(d: T): T {
  const bad = new Set((d.photos ?? []).filter((x) => x.stamped).map((x) => x.index));
  if (!bad.size) return d;
  const ok = (i: number | null) => (i != null && bad.has(i) ? null : i);
  const note = `워터마크·글자 박힌 사진(${[...bad].map((i) => i + 1).join(", ")}번째)은 상세에서 뺐어요. 깨끗한 사진이 있으면 올려 주세요`;
  return {
    ...d,
    hero: { ...d.hero, imageIndex: ok(d.hero.imageIndex) },
    points: d.points.map((pt) => ({ ...pt, imageIndex: ok(pt.imageIndex) })),
    inBoxImageIndex: ok(d.inBoxImageIndex),
    howtoImages: d.howtoImages?.map(ok),
    checkBeforeUpload: [...d.checkBeforeUpload.filter((c) => !c.startsWith("워터마크")), note],
  };
}

/** 연출 컷 기준으로 넘길 수 있는 셀러 사진(워터마크·통이미지 제외). */
export const cleanPhotoIndexes = (d: Pick<Detail, "photos">, count: number) =>
  [...Array(count).keys()].filter((i) => !d.photos?.find((x) => x.index === i)?.stamped);

/** 지금 안의 첫 화면·색·글꼴·순서를 안 하나로 떼어 낸다. */
export function snapshot(d: Detail, name: string): Concept {
  const { label, kicker, headline, emphasis } = d.hero;
  return { name, hook: d.hook, hero: { label, kicker, headline, emphasis }, palette: d.palette, font: d.font, order: d.order, colors: d.colors ?? null, en: d.en ?? null };
}

/** AI가 준 섹션 순서를 다듬는다: 아는 섹션만 한 번씩, 첫 화면 맨 앞, 배송 안내는 맨 끝. */
export function cleanOrder(order: readonly string[] | undefined): BlockId[] | undefined {
  if (!order) return undefined;
  const ids = [...new Set(order)].filter((b): b is BlockId => (BLOCK_IDS as string[]).includes(b) && b !== "hero" && b !== "notice");
  return ["hero", ...ids, "notice"];
}

/** 안 하나를 지금 상세페이지에 입힌다. 내용(POINT·FAQ 등)은 그대로. */
const wear = (d: Detail, c: Concept): Detail => ({
  ...d, hook: c.hook, hero: { ...d.hero, ...c.hero }, palette: c.palette, font: c.font,
  order: c.order, colors: c.colors ?? null, en: c.en ?? null,
});

/** 1·2·3안 탭 바꾸기: 지금 안(고친 글자 포함)을 제자리에 저장하고 고른 안을 입힌다. */
export function applyConcept(d: Detail, i: number): Detail {
  const cs = d.concepts ?? [];
  const now = d.active ?? 0;
  if (!cs[i] || i === now) return d;
  const saved = cs.map((c, k) => (k === now ? snapshot(d, c.name) : c));
  return { ...wear(d, saved[i]), concepts: saved, active: i };
}

/** 안을 하나 더 붙이고 바로 그 안으로 바꾼다(레퍼런스 사진으로 만든 안 등). 안은 4개까지. */
export function addConcept(d: Detail, c: Concept): Detail {
  const base = d.concepts?.length ? d : { ...d, concepts: [snapshot(d, "1안")], active: 0 };
  const cs = [...base.concepts!, c].slice(-4);
  return applyConcept({ ...base, concepts: cs, active: Math.min(base.active ?? 0, cs.length - 2) }, cs.length - 1);
}

/** AI 결과를 저장할 모양으로: 안 목록을 만들고, 사진·어긋남·폰 폭 메모를 붙인다. */
function finish(d: DetailPage, prev?: Detail): Detail {
  const { alts, concept, ...rest } = d;
  let out: Detail = dropStamped({ ...rest, checkBeforeUpload: rest.checkBeforeUpload.filter((c) => !isAutoNote(c) || c.startsWith("근거 확인:") || c.startsWith("쓸 수 없는 표현:")) });
  if (prev?.concepts?.length) {
    // 말로 고치기: 다른 안은 그대로 두고 지금 안만 새 결과로
    const active = prev.active ?? 0;
    out = { ...out, order: prev.order, colors: prev.colors, en: prev.en, concepts: prev.concepts.map((c, k) => (k === active ? snapshot({ ...out, order: prev.order }, c.name) : c)), active };
  } else if (prev) {
    out = { ...out, order: prev.order };
  } else {
    out = { ...out, concepts: [snapshot(out, concept), ...alts.map((a) => ({ ...a, order: cleanOrder(a.order) }))], active: 0 };
  }
  const notes = [
    ...(out.conflicts ?? []).map((c) => `원본끼리 달라요: ${c.what} (${c.a} / ${c.b}). 맞는 쪽을 확인해 주세요`),
    ...phoneNotes(out),
  ];
  return { ...out, checkBeforeUpload: [...new Set([...out.checkBeforeUpload, ...notes])] };
}

export async function generateDetailPage(p: GenerateInput): Promise<Detail> {
  return finish(await checked(p, await ask(p, "위 상품으로 상세페이지를 짜 주세요.", "medium")));
}

/** 셀러가 말로 고쳐 달라고 한 것을 반영한다. 섹션 순서와 다른 안은 그대로 둔다. */
export async function reviseDetailPage(p: GenerateInput, current: Detail, instruction: string): Promise<Detail> {
  const { order, concepts, active, colors, en, ...d } = current;
  const now = { ...d, concept: concepts?.[active ?? 0]?.name ?? "1안", alts: [], myth: d.myth ?? null, howtoImages: d.howtoImages ?? [], conflicts: d.conflicts ?? [],
    checkBeforeUpload: d.checkBeforeUpload.filter((c) => !isAutoNote(c)) };
  return finish(await checked(p, await ask(p, reviseTask(now, instruction), "low", true, MODEL.edit), MODEL.edit), current);
}

/** 레퍼런스 사진(셀러가 좋다고 고른 남의 상세페이지 화면) 한 장에서 색·글꼴·분위기만 읽는 형식. 글과 사진은 가져오지 않는다. */
const RefStyle = z.object({
  name: z.string().describe("안 이름 6~10자 (예: 브랜드 미니멀형)"),
  colors: z.object({
    bg: z.string().regex(/^#[0-9A-Fa-f]{6}$/).describe("넓은 바탕색"), main: z.string().regex(/^#[0-9A-Fa-f]{6}$/).describe("제목·띠 색"),
    point: z.string().regex(/^#[0-9A-Fa-f]{6}$/).describe("가격·버튼·배지 색"), ink: z.string().regex(/^#[0-9A-Fa-f]{6}$/).describe("본문 글자색"),
  }).describe("레퍼런스에서 뽑은 색. 글자 번짐·사진 속 색이 아니라 디자인에 쓴 색"),
  palette: z.enum(PALETTE_IDS).describe("레퍼런스 색에 가장 가까운 기본 색조합"),
  font: z.enum(FONT_IDS).describe("레퍼런스 제목 글꼴에 가장 가까운 것"),
  englishTitles: z.boolean().describe("레퍼런스가 섹션마다 큰 영문 제목을 쓰면 true"),
  hook: z.object({ structure: z.enum(keys(HOOKS)), why: z.string() }),
  hero: z.object({ label: z.string(), kicker: z.string().nullable(), headline: z.string(), emphasis: z.string().nullable() })
    .describe("레퍼런스 말투에 맞춘 첫 화면. 사실은 지금 상세페이지에 있는 것만"),
  en: z.array(z.object({ block: z.enum(BLOCK_IDS as [BlockId, ...BlockId[]]), index: z.number().int().nullable(), text: z.string().describe("영문 대문자 1~3단어, 이 상품 사실에서 (예: 45° DRAIN)") }))
    .describe("englishTitles면 섹션마다(POINT는 index별) 큰 영문 제목, 아니면 빈 배열"),
  order: z.array(z.enum(BLOCK_IDS as [BlockId, ...BlockId[]])).describe("레퍼런스 흐름에 맞춘 섹션 순서, hero가 맨 앞"),
});

/** 레퍼런스 사진 한 장으로 안을 하나 더 만든다. */
export async function referenceConcept(p: GenerateInput, current: Detail, reference: Buffer): Promise<Concept> {
  const { concepts, ...d } = current;
  const res = await client.beta.messages.parse({
    model: MODEL.edit,
    max_tokens: 6000,
    output_config: { effort: "low", format: betaZodOutputFormat(RefStyle) },
    system: `${SYSTEM}\n\n레퍼런스 안\n- 첨부한 사진은 셀러가 좋다고 고른 다른 상세페이지 화면이다. 색·글꼴 느낌·여백·제목 방식만 가져오고, 그 안의 글·사진·브랜드 이름은 가져오지 않는다.\n- 문구는 지금 상세페이지의 사실로만 새로 쓴다.`,
    messages: [{
      role: "user",
      content: [
        { type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: reference.toString("base64") } },
        { type: "text" as const, text: `지금 상세페이지(JSON):\n${JSON.stringify({ ...d, photos: undefined, shots: undefined })}\n\n이 레퍼런스 느낌으로 안을 하나 더 만들어 주세요.` },
      ],
    }],
  }).catch((e) => {
    if (e instanceof Anthropic.AuthenticationError || (e instanceof Error && /apiKey|authToken/.test(e.message)))
      throw new Error("AI 연결 설정이 아직 안 돼 있어요. 운영자에게 알려 주세요.");
    throw e;
  });
  const r = res.parsed_output;
  if (!r) throw new Error("레퍼런스를 읽지 못했어요");
  const c: Concept = { name: r.name, hook: r.hook, hero: r.hero, palette: r.palette, font: r.font, order: cleanOrder(r.order), colors: r.colors, en: r.englishTitles ? r.en : null };
  // 레퍼런스 안 문구도 같은 검사를 거친다(고치지는 않고 셀러에게 알림)
  const issues = checkDetail({ hero: c.hero, en: c.en }, sourceWithPhotos(sourceOf(p), current), current.productType);
  if (issues.length) throw new Error(`레퍼런스 안 문구에 근거 없는 표현이 있어 다시 만들어 주세요: ${issueNotes(issues)[0]}`);
  return c;
}

// 지금 화면에 사진 자리가 있는 섹션. scenes·highlight 컷은 화면에 자리가 생기면 연다.
export const SHOT_PLACES = ["hero", "points", "inBox", "howto"] as const;
export type PlannedShot = DetailPage["shots"][number];

/** 만든 연출 컷(사진 번호 i)을 계획한 섹션에 걸고, 계획 목록에서 뺀다. */
export function placeShot(d: Detail, s: PlannedShot, i: number): Detail {
  const key = JSON.stringify(s);
  const next: Detail = { ...d, shots: d.shots.filter((x) => JSON.stringify(x) !== key) };
  if (s.block === "hero") return { ...next, hero: { ...d.hero, imageIndex: i } };
  if (s.block === "inBox") return { ...next, inBoxImageIndex: i };
  if (s.block === "howto") {
    const k = s.index != null && d.howto[s.index] != null ? s.index : d.howto.findIndex((_, j) => d.howtoImages?.[j] == null);
    if (k >= 0) return { ...next, howtoImages: d.howto.map((_, j) => (j === k ? i : d.howtoImages?.[j] ?? null)) };
  }
  if (s.block === "points") {
    const k = s.index != null && d.points[s.index] ? s.index : d.points.findIndex((pt) => pt.imageIndex == null);
    if (k >= 0) return { ...next, points: d.points.map((pt, j) => (j === k ? { ...pt, imageIndex: i } : pt)) };
  }
  return next;
}
