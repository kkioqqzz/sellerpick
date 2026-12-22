// 연출 컷: 상세페이지 섹션마다 Higgsfield로 만들 사진 계획과 프롬프트.
// 컷 종류·빛·구도 값은 크몽 에이전시 식품 상세 208개를 본 결과와 Higgsfield 상품 촬영 틀에서 가져왔다.
import type { PaletteId } from "./detail-design";
import { PALETTES } from "./detail-design";

export const SHOT_RECIPES = {
  heroBright: {
    name: "첫 화면 밝은 정물", ratio: "4:5",
    composition: "hero product centered slightly low, generous calm space above that blends into a softly blurred background, eye-level 15° down",
    lighting: "large diffused softbox 45° camera-left, white bounce camera-right, soft natural shadow, 5000K",
    lens: "85mm f/4, shallow depth of field, product tack sharp",
    style: "premium Korean e-commerce food photography, clean and appetizing",
  },
  heroDark: {
    name: "첫 화면 어두운 연출", ratio: "4:5",
    composition: "hero product on a dark stone slab, 3/4 view, background falls off to near black",
    lighting: "strip softbox rim light from behind 3/4 right, small top softbox at 45°, deep controlled shadows, 5000K",
    lens: "100mm f/5.6, product fully sharp",
    style: "dramatic still life, rich contrast, luxurious gift mood",
  },
  cutMacro: {
    name: "단면·속살 근접", ratio: "1:1",
    composition: "extreme close-up of the cut or opened product showing its inside texture, a few juice droplets frozen in the air",
    lighting: "side raking light 80° to reveal texture, small fill, 5500K",
    lens: "100mm macro f/4",
    style: "mouth-watering macro food photography",
  },
  origin: {
    name: "산지·수확", ratio: "4:3",
    composition: "farmer's hands harvesting the product in the field, product in focus, field softly blurred behind",
    lighting: "golden hour backlight 3500K, warm rim on leaves, gentle fill from a reflector",
    lens: "35mm f/2.8",
    style: "honest documentary farm photography, natural skin",
  },
  fresh: {
    name: "세척·신선 물방울", ratio: "1:1",
    composition: "product being rinsed, water splash and droplets frozen around it, clean background",
    lighting: "hard strobe 5500K from top left, every droplet crisp",
    lens: "100mm f/8, 1/8000s freeze",
    style: "high-speed splash photography, fresh and cold",
  },
  table: {
    name: "식탁 장면", ratio: "4:5",
    composition: "product served on a set table with simple props, top-down 60°, one hand reaching in",
    lighting: "window light from camera-left 4500K, soft shadows",
    lens: "50mm f/2",
    style: "warm Korean home dining lifestyle",
  },
  handHeld: {
    name: "손에 든 근접", ratio: "4:5",
    composition: "a hand holding the product toward the camera, product fills one third of the frame",
    lighting: "soft daylight 5000K, gentle backlight",
    lens: "50mm f/2.2",
    style: "natural lifestyle close-up",
  },
  gift: {
    name: "선물 상자 개봉", ratio: "4:3",
    composition: "gift box opened from above at 30°, product neatly packed inside, ribbon and tissue paper",
    lighting: "warm soft key 3500K, subtle vignette",
    lens: "50mm f/4",
    style: "premium gift unboxing",
  },
  process: {
    name: "과정(선별·포장)", ratio: "1:1",
    composition: "workers' gloved hands sorting and packing the product on a clean work table",
    lighting: "bright even workshop light 5000K with soft shadows",
    lens: "35mm f/4",
    style: "clean food factory documentary",
  },
  closing: {
    name: "마지막 분위기 컷", ratio: "16:9",
    composition: "wide still life of the product with natural props, top of the frame darkens naturally",
    lighting: "low warm side light 4000K, long soft shadows",
    lens: "50mm f/5.6",
    style: "calm editorial food still life",
  },
} as const;
export type ShotRecipe = keyof typeof SHOT_RECIPES;
export const SHOT_RECIPE_IDS = Object.keys(SHOT_RECIPES) as [ShotRecipe, ...ShotRecipe[]];

const AVOID = [
  "any text, letters, numbers, logos, labels or watermarks in the image", "flat solid color bands",
  "plastic or waxy food texture", "deformed hands or extra fingers", "over-processed HDR", "flat fluorescent light",
  "stock-photo poses", "items, sizes or colors that differ from the reference product",
];

export type Shot = { recipe: ShotRecipe; subject: string; props: string };

/** Higgsfield 프롬프트 틀([SUBJECT]…[AVOID])로 조립한다. 상품 묘사(subject)는 원본 사실만 담긴 영어 한 줄. */
export function shotPrompt(s: Shot, palette: PaletteId): string {
  const r = SHOT_RECIPES[s.recipe], p = PALETTES[palette];
  return [
    `[SUBJECT] ${s.subject}. Keep the product identical to the reference photo.`,
    `[COMPOSITION] ${r.composition}${s.props ? `; props: ${s.props}` : ""}. Aspect ratio ${r.ratio}.`,
    `[LIGHTING] ${r.lighting}.`,
    `[LENS & CAMERA] ${r.lens}.`,
    `[MATERIALS & TEXTURE] true-to-life surface texture of the product, natural moisture, no retouched gloss.`,
    `[COLOR PALETTE] harmonize with page colors ${p.bg} (background) and ${p.main} (main); product keeps its real color.`,
    `[STYLE REFERENCE] ${r.style}.`,
    `[QUALITY MARKERS] sharp focus on the product, realistic depth of field, natural color.`,
    `[AVOID] ${AVOID.join(", ")}.`,
    "resolution: 2k",
  ].join("\n");
}

// Higgsfield API (api.higgsfield.ai). 키: HIGGSFIELD_KEY_ID, HIGGSFIELD_KEY_SECRET (open.higgsfield.ai).
// 요청 → status_url을 돌며 기다림 → completed면 images[0].url (docs.higgsfield.ai/docs/concepts/requests, polling).
// shortcut: 키가 없어 실제 호출은 검증 못 함. 키를 받으면 estimate로 장당 값부터 재고, 응답 모양을 맞출 것.
const API = "https://api.higgsfield.ai";
function auth() {
  const id = process.env.HIGGSFIELD_KEY_ID, secret = process.env.HIGGSFIELD_KEY_SECRET;
  if (!id || !secret) throw new Error("연출 컷 생성 설정(Higgsfield 키)이 아직 안 돼 있어요.");
  return { Authorization: `Key ${id}:${secret}`, "Content-Type": "application/json" };
}
const body = (s: Shot, palette: PaletteId, productImages: string[]) => ({
  prompt: shotPrompt(s, palette),
  image_urls: productImages.slice(0, 16), // 상품 사진이 먼저
  aspect_ratio: SHOT_RECIPES[s.recipe].ratio,
  resolution: "2k",
});

/** 컷 하나 값(달러). 셀러에게 크레딧으로 먼저 보여 줄 때 쓴다. */
export async function estimateShot(s: Shot, palette: PaletteId, productImages: string[]): Promise<number> {
  const res = await fetch(`${API}/estimate/marketing-studio/image`, { method: "POST", headers: auth(), body: JSON.stringify(body(s, palette, productImages)) });
  if (!res.ok) throw new Error(`연출 컷 값 확인 실패 (${res.status})`);
  return (await res.json()).usd;
}

/** 컷 하나 생성 요청. 결과는 7일만 보관되니 받은 즉시 우리 저장소로 옮긴다. */
export async function requestShot(s: Shot, palette: PaletteId, productImages: string[]): Promise<{ status_url: string }> {
  if (!productImages.length) throw new Error("연출 컷은 상품 사진이 한 장 이상 있어야 만들어요.");
  const res = await fetch(`${API}/marketing-studio/image`, { method: "POST", headers: auth(), body: JSON.stringify(body(s, palette, productImages)) });
  if (!res.ok) throw new Error(`연출 컷 생성 실패 (${res.status})`);
  return res.json();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 요청한 컷이 끝날 때까지 기다려 결과 이미지 주소를 준다. 2초에서 1.5배씩, 10초까지 늘려 가며 확인한다. */
export async function waitShot(statusUrl: string, timeoutMs = 240_000): Promise<string> {
  // 키를 실어 보내는 곳이라 학스필드 주소만 연다.
  if (!statusUrl?.startsWith(`${API}/`)) throw new Error("연출 컷 상태 주소가 이상해요.");
  const end = Date.now() + timeoutMs;
  for (let wait = 2000; Date.now() < end; wait = Math.min(wait * 1.5, 10_000)) {
    await sleep(wait);
    const res = await fetch(statusUrl, { headers: auth() }).catch(() => null);
    if (!res || res.status >= 500) continue;
    if (!res.ok) throw new Error(`연출 컷 상태 확인 실패 (${res.status})`);
    const j = (await res.json()) as { status: string; images?: { url: string }[] };
    if (j.status === "completed" && j.images?.[0]?.url) return j.images[0].url;
    if (["failed", "nsfw", "canceled"].includes(j.status)) throw new Error(`연출 컷을 만들지 못했어요 (${j.status})`);
  }
  throw new Error("연출 컷이 너무 오래 걸려요. 잠시 후 다시 해 주세요.");
}
