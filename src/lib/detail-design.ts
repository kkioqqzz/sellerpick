// 상세페이지 디자인 규칙: 화면에도 쓰고 서버에서도 쓰는 값만 둔다 (AI SDK를 끌어오지 않게 따로 뺐다).
import type { Colors, Detail } from "./detail-page";

// 색은 4가지 역할: 바탕(넓게 60%) · 메인(제목·띠 30%) · 포인트(가격·버튼·배지 하나 10%) · 글자.
export const PALETTES = {
  sky: { name: "블랙 × 스카이블루", fit: "스킨케어", bg: "#000000", main: "#039CDE", point: "#7FCBEF", ink: "#FFFFFF" },
  berry: { name: "크림 × 딸기 핑크", fit: "디저트·베이커리", bg: "#FBF4EA", main: "#C8405A", point: "#DB8E98", ink: "#4A2A2A" },
  burgundy: { name: "회백 × 버건디", fit: "김치·장류", bg: "#F2F0EE", main: "#9D2130", point: "#F1D17A", ink: "#2A2A2A" },
  honey: { name: "살구 × 꿀 노랑", fit: "건강차·간식", bg: "#FAE3D0", main: "#FFD74C", point: "#E98A22", ink: "#593B12" },
  mocha: { name: "샌드 베이지 × 모카", fit: "쌀·곡물", bg: "#F7F3EE", main: "#886954", point: "#B79C87", ink: "#3A302A" },
  navy: { name: "화이트 × 네이비", fit: "음료", bg: "#FFFFFF", main: "#1F3B70", point: "#E5524B", ink: "#2A3550" },
  brick: { name: "한지 × 진갈색", fit: "반찬·전통 음식", bg: "#F6F1E7", main: "#402C15", point: "#A1532E", ink: "#2F2418" },
  corn: { name: "옥수수 옐로 × 딥그린", fit: "제철 농산물", bg: "#FFF2D6", main: "#1B5C2D", point: "#FFC41A", ink: "#111111" },
  forest: { name: "아이보리 × 딥그린", fit: "전통주·차", bg: "#F4F2EC", main: "#3D694F", point: "#4E4428", ink: "#333330" },
  orange: { name: "크림 × 오렌지", fit: "명절 선물", bg: "#FCF4F0", main: "#FF7000", point: "#714E26", ink: "#111111" },
  lilac: { name: "연보라 × 진보라", fit: "포도·블루베리·자색 과일(밝은 사진)", bg: "#F4ECF7", main: "#4B1D66", point: "#D23F86", ink: "#2A1838" },
  grape: { name: "검보라 × 포도즙 자주", fit: "과일 선물·와인·프리미엄 농산물(어두운 연출 사진)", bg: "#150A1D", main: "#2E1440", point: "#E2549A", ink: "#FFFFFF" },
  char: { name: "먹색 × 고추 빨강", fit: "국물요리·고기·밀키트(어두운 연출 사진)", bg: "#141111", main: "#2A1F1A", point: "#E0362C", ink: "#FFFFFF" },
  plain: { name: "무채색", fit: "그 밖의 상품", bg: "#F5F5F3", main: "#3D3D3D", point: "#E5524B", ink: "#222222" },
} as const;
export type PaletteId = keyof typeof PALETTES;
export const PALETTE_IDS = Object.keys(PALETTES) as [PaletteId, ...PaletteId[]];

// 제목 글꼴: 큰 글자(첫 줄·소제목·큰 숫자)만 상품 주제에 맞춰 바꾸고, 본문은 읽기 쉬운 Pretendard 그대로 둔다.
// 글꼴 파일은 layout.tsx에서 @fontsource로 불러온다(우리 서버에서 나가야 이미지로 받을 때도 그대로 박힌다).
export const FONTS = {
  basic: { name: "프리텐다드", fit: "가전·생활용품·그 밖의 상품", family: '"Pretendard Variable", Pretendard', weight: 800 },
  bold: { name: "검은고딕", fit: "특가·공구·스포츠", family: '"Black Han Sans"', weight: 400 },
  round: { name: "주아", fit: "과일·간식·유아·반려동물", family: '"Jua"', weight: 400 },
  neat: { name: "도현", fit: "가공식품·주방용품", family: '"Do Hyeon"', weight: 400 },
  warm: { name: "고운바탕", fit: "농산물·전통 식품·차", family: '"Gowun Batang"', weight: 700 },
  classic: { name: "나눔명조", fit: "화장품·패션·고급 선물", family: '"Nanum Myeongjo"', weight: 800 },
} as const;
export type FontId = keyof typeof FONTS;
export const FONT_IDS = Object.keys(FONTS) as [FontId, ...FontId[]];

/** 제목 글꼴 CSS 변수. 예전에 만든 상세페이지처럼 글꼴이 없으면 기본(프리텐다드). */
export function fontVars(id: FontId | undefined): Record<string, string> {
  const f = (id && FONTS[id]) || FONTS.basic;
  return { "--head": `${f.family}, "Pretendard Variable", sans-serif`, "--head-w": String(f.weight) };
}

// 고객이 궁금해하는 순서: 내 얘기인가 → 뭐가 좋아지나 → 얼마나 → 왜 이거 → 뭐가 오나 → 어떻게 쓰나 → 망설임 풀기.
export const BLOCKS = {
  hero: "첫 화면", forWhom: "이런 분께", myth: "오해 바로잡기", points: "좋은 점", scenes: "숫자를 장면으로", highlight: "주인공 하나",
  compare: "비교표", inBox: "받는 구성", howto: "쓰는 법", spec: "상품 정보", faq: "자주 묻는 질문", notice: "배송·교환 안내",
} as const;
export type BlockId = keyof typeof BLOCKS;
export const BLOCK_IDS = Object.keys(BLOCKS) as BlockId[];

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
/** 색 위에 올릴 글자색: 대비가 더 큰 쪽(검정 또는 흰색). */
export const onColor = (hex: string) => (contrast(hex, "#111111") >= contrast(hex, "#FFFFFF") ? "#111111" : "#FFFFFF");

/** 상세페이지에 쓰는 CSS 색 변수. 메인 색이 바탕에서 안 읽히면(예: 노랑) 강조 글자는 포인트나 글자색으로 바꾼다. */
export function paletteVars(id: PaletteId, colors?: Colors | null): Record<string, string> {
  const base = PALETTES[id] ?? PALETTES.plain;
  // 레퍼런스에서 뽑은 색: 본문 글자가 바탕에서 안 읽히면 검정·흰색 중 읽히는 쪽으로
  const c = colors ? { ...colors, ink: contrast(colors.ink, colors.bg) >= 4.5 ? colors.ink : onColor(colors.bg) } : base;
  const light = onColor(c.bg) === "#111111";
  const accent = contrast(c.main, c.bg) >= 3 ? c.main : contrast(c.point, c.bg) >= 3 ? c.point : c.ink;
  return {
    "--bg": c.bg, "--ink": c.ink, "--main": c.main, "--point": c.point, "--accent": accent,
    "--on-main": onColor(c.main), "--on-point": onColor(c.point),
    // 첫 화면 띠 위 강조 낱말: 포인트 색이 띠에서 읽히면 포인트, 아니면 띠 글자색
    "--em-on-main": contrast(c.point, c.main) >= 3 ? c.point : onColor(c.main),
    "--card": light ? `color-mix(in srgb, #fff 72%, ${c.bg})` : `color-mix(in srgb, ${c.ink} 9%, ${c.bg})`,
    "--line": `color-mix(in srgb, ${c.ink} 14%, transparent)`,
  };
}

/** 글자를 바로 고칠 때 받는 경로 (예: hero.headline, points.1.title). 그 자리에 글자가 있어야만 바꾼다. */
export function setTextAt<T extends object>(obj: T, path: string, value: string): T {
  const keys = path.split(".");
  if (!keys.length || keys.some((k) => !/^(?:[a-zA-Z]+|\d+)$/.test(k))) throw new Error("고칠 수 없는 자리예요");
  const copy = structuredClone(obj) as Record<string, unknown>;
  let cur: Record<string, unknown> = copy;
  for (const k of keys.slice(0, -1)) {
    const next = Object.hasOwn(cur, k) ? cur[k] : undefined;
    if (!next || typeof next !== "object") throw new Error("고칠 수 없는 자리예요");
    cur = next as Record<string, unknown>;
  }
  const last = keys.at(-1)!;
  if (!Object.hasOwn(cur, last) || typeof cur[last] !== "string") throw new Error("고칠 수 없는 자리예요");
  cur[last] = value;
  return copy as T;
}

/** 지금 보여 줄 섹션: 셀러가 정한 순서대로, 내용이 있는 것만. */
export function shownBlocks(d: Detail, hasNotice: boolean): BlockId[] {
  return orderOf(d).filter((b) => hasBlock(d, b, hasNotice));
}

/** 그 섹션에 보여 줄 내용이 있는지. */
export function hasBlock(d: Detail, b: BlockId, hasNotice: boolean): boolean {
  const has: Record<BlockId, boolean> = {
    hero: true, forWhom: d.forWhom.length > 0, myth: !!d.myth, points: d.points.length > 0, scenes: d.scenes.length > 0, highlight: !!d.highlight,
    compare: !!d.compare && d.compare.rows.length > 0, inBox: d.inBox.length > 0, howto: d.howto.length > 0,
    spec: d.spec.length > 0, faq: d.faq.length > 0, notice: hasNotice,
  };
  return has[b];
}

export const orderOf = (d: { order?: BlockId[] }): BlockId[] => d.order ?? BLOCK_IDS;

/** 섹션 옮기기·숨기기·다시 보이기. 옮길 때는 화면에 보이는 섹션끼리만 자리를 바꾼다. */
export function arrange(order: BlockId[], id: BlockId, op: "up" | "down" | "hide" | "show", shown: BlockId[] = order): BlockId[] {
  if (op === "hide") return order.filter((b) => b !== id);
  if (op === "show") {
    if (order.includes(id)) return order;
    const at = order.findIndex((b) => BLOCK_IDS.indexOf(b) > BLOCK_IDS.indexOf(id));
    return at < 0 ? [...order, id] : [...order.slice(0, at), id, ...order.slice(at)];
  }
  const i = order.indexOf(id);
  const step = op === "up" ? -1 : 1;
  let j = i + step;
  while (j >= 0 && j < order.length && !shown.includes(order[j])) j += step;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const n = [...order];
  [n[i], n[j]] = [n[j], n[i]];
  return n;
}

/** 제목에서 색으로 강조할 낱말 하나를 나눈다. 낱말이 없거나 제목에 없으면 null(그냥 제목만 그린다). */
export function splitEmphasis(text: string, word: string | null | undefined): [string, string, string] | null {
  const w = word?.trim();
  const at = w ? text.indexOf(w) : -1;
  return w && at >= 0 ? [text.slice(0, at), w, text.slice(at + w.length)] : null;
}
