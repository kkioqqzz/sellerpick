// 상세페이지를 셀러가 직접 고칠 수 있는 파일로 내보낸다(브라우저에서만 돈다).
// - 파워포인트: 섹션(POINT는 하나씩)마다 슬라이드 한 장. 화면에 그려진 자리 그대로 글 상자·도형·사진을 놓아 글자를 바로 고칠 수 있다.
// - HTML 한 파일: 글자를 눌러 고치고, 폰 폭으로 보고, 860 PNG로 받는 버튼이 들어 있다. 사진은 파일 안에 넣는다.
import { FONTS } from "./detail-design";

const PX_PER_IN = 96;
const inch = (px: number) => px / PX_PER_IN;

/** 슬라이드 하나가 되는 조각: POINT는 하나씩, 나머지는 섹션 통째로. */
export const exportUnits = (page: HTMLElement) =>
  [...page.querySelectorAll<HTMLElement>(".dp-block > section:not(.dp-points), .dp-pt")];

function hex(css: string): { hex: string; alpha: number } | null {
  const m = css.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const [r, g, b, a = "1"] = m[1].split(/[\s,/]+/).filter(Boolean);
  const alpha = Number(a);
  if (!alpha) return null;
  return { hex: [r, g, b].map((v) => Math.round(Number(v)).toString(16).padStart(2, "0")).join("").toUpperCase(), alpha };
}

/** 조각 안에서 겹쳐 곱한 투명도(dp-body의 .72 같은 것). */
function opacityOf(el: Element, root: Element) {
  let o = 1;
  for (let n: Element | null = el; n && n !== root.parentElement; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
  return o;
}

const fontFace = (family: string) => {
  const first = family.split(",")[0].trim().replace(/["']/g, "");
  return first.startsWith("Pretendard") ? "Pretendard" : first;
};

async function dataUrl(src: string): Promise<string | null> {
  try {
    const blob = await (await fetch(src)).blob();
    return await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(blob); });
  } catch {
    return null;
  }
}

/** 실제 그림 바탕(투명이면 위로 올라가며 찾는다). */
function surface(el: Element): string {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const c = hex(getComputedStyle(n).backgroundColor);
    if (c) return c.hex;
  }
  return "FFFFFF";
}

type Run = { text: string; options: Record<string, unknown> };
function runStyle(el: Element, root: Element) {
  const cs = getComputedStyle(el);
  const c = hex(cs.color);
  const op = opacityOf(el, root) * (c?.alpha ?? 1);
  return {
    color: c?.hex ?? "000000", bold: Number(cs.fontWeight) >= 600, fontFace: fontFace(cs.fontFamily),
    fontSize: Math.round(parseFloat(cs.fontSize) * 0.75 * 10) / 10, ...(op < 0.99 ? { transparency: Math.round((1 - op) * 100) } : {}),
  };
}

/** 글자가 바로 들어 있는 요소를 글 상자 하나로(안쪽 em·small은 같은 상자 안 다른 색 글자로). */
function textRuns(el: Element, root: Element): Run[] {
  const base = runStyle(el, root);
  return [...el.childNodes].flatMap((n): Run[] => {
    if (n.nodeType === Node.TEXT_NODE) return n.textContent ? [{ text: n.textContent, options: base }] : [];
    if (n instanceof HTMLElement && n.innerText) return [{ text: n.innerText, options: runStyle(n, root) }];
    return [];
  });
}

const ownText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());

/** 파워포인트(.pptx)로 받는다. 글꼴(Pretendard 등)은 셀러 PC에 깔려 있어야 똑같이 보인다. */
export async function exportPptx(page: HTMLElement, fileName: string) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  const units = exportUnits(page);
  const W = page.getBoundingClientRect().width;
  const H = Math.max(...units.map((u) => u.getBoundingClientRect().height));
  pptx.defineLayout({ name: "DETAIL", width: inch(W), height: inch(H) });
  pptx.layout = "DETAIL";

  for (const unit of units) {
    const slide = pptx.addSlide();
    const box = unit.getBoundingClientRect();
    slide.background = { color: surface(unit) };
    const at = (r: DOMRect) => ({ x: inch(r.left - box.left), y: inch(r.top - box.top), w: inch(r.width), h: inch(r.height) });
    const done = new Set<Element>();
    for (const el of unit.querySelectorAll<HTMLElement>("*")) {
      if (el.closest(".dp-tools") || [...done].some((d) => d.contains(el))) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (el instanceof HTMLImageElement) {
        const data = await dataUrl(el.currentSrc || el.src);
        if (data) slide.addImage({ data, ...at(r), sizing: { type: "cover", w: inch(r.width), h: inch(r.height) } });
        continue;
      }
      const bg = hex(cs.backgroundColor);
      if (bg) {
        const rr = cs.borderTopLeftRadius;
        const radius = rr.endsWith("%") ? (parseFloat(rr) / 100) * Math.min(r.width, r.height) * 2 : parseFloat(rr) || 0;
        const round = radius >= Math.min(r.width, r.height) / 2 - 1;
        slide.addShape(round && Math.abs(r.width - r.height) < 2 ? "ellipse" : radius ? "roundRect" : "rect", {
          ...at(r), fill: { color: bg.hex, ...(bg.alpha < 1 ? { transparency: Math.round((1 - bg.alpha) * 100) } : {}) },
          line: { color: bg.hex, width: 0 }, ...(radius && !round ? { rectRadius: inch(Math.min(radius, r.height / 2)) } : {}),
        });
      }
      if (ownText(el)) {
        done.add(el);
        const pad = 6; // 글꼴 차이로 줄이 바뀌지 않게 상자를 조금 넓힌다
        const lh = parseFloat(cs.lineHeight);
        slide.addText(textRuns(el, unit), {
          x: inch(r.left - box.left + parseFloat(cs.paddingLeft) - pad), y: inch(r.top - box.top + parseFloat(cs.paddingTop)),
          w: inch(r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) + pad * 2),
          h: inch(r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)),
          align: cs.textAlign === "center" ? "center" : cs.textAlign === "right" ? "right" : "left", valign: "top", margin: 0,
          ...(lh ? { lineSpacing: Math.round(lh * 0.75) } : {}), fit: "none", ...(cs.whiteSpace === "nowrap" ? { wrap: false } : {}),
        });
      }
    }
  }
  await pptx.writeFile({ fileName: `${fileName}.pptx` });
}

// 내보낸 HTML에서 쓸 글꼴: 프리텐다드 + 제목 글꼴(@fontsource) + 영문 제목(Poppins). 셀러 PC에서 열어도 보이게 CDN 주소로.
const FONT_LINKS = [
  "https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css",
  ...Object.entries(FONTS).filter(([id]) => id !== "basic").map(([, f]) =>
    `https://cdn.jsdelivr.net/npm/@fontsource/${f.family.replaceAll('"', "").toLowerCase().replaceAll(" ", "-")}@5/${f.weight}.css`),
  "https://cdn.jsdelivr.net/npm/@fontsource/poppins@5/700.css",
];

// 받은 HTML 안에서 도는 작은 도구: 폰 폭 보기, 860 PNG로 받기. 고친 글자는 그대로 저장(Ctrl+S)된다.
const BAR = `<div id="sp-bar"><b>셀러픽 수정용</b><span>글자를 눌러 고친 뒤 받으세요</span>
<button id="sp-phone">폰 폭(390)으로 보기</button><button id="sp-png">860 PNG로 받기</button></div>`;
const SCRIPT = `<script src="https://cdn.jsdelivr.net/npm/html-to-image@1.11.13/dist/html-to-image.js"></script>
<script>
const page = document.querySelector(".dp"), stage = document.getElementById("sp-stage");
let phone = false;
const fit = () => { const w = phone ? 390 : Math.min(innerWidth, 860); stage.style.width = w + "px"; page.style.zoom = String(w / 860); };
addEventListener("resize", fit); fit();
document.getElementById("sp-phone").onclick = (e) => { phone = !phone; e.target.textContent = phone ? "원래 폭으로" : "폰 폭(390)으로 보기"; fit(); };
document.getElementById("sp-png").onclick = async () => {
  const z = page.style.zoom; page.style.zoom = "1";
  page.querySelectorAll("[contenteditable]").forEach((n) => n.removeAttribute("contenteditable"));
  try {
    await document.fonts.ready;
    const all = await htmlToImage.toCanvas(page, { pixelRatio: 1 });
    for (let i = 0; i * 2000 < all.height; i++) {
      const c = document.createElement("canvas"); c.width = all.width; c.height = Math.min(2000, all.height - i * 2000);
      c.getContext("2d").drawImage(all, 0, -i * 2000);
      const a = document.createElement("a"); a.href = c.toDataURL("image/png"); a.download = document.title + "-860-" + String(i + 1).padStart(2, "0") + ".png"; a.click();
      await new Promise((r) => setTimeout(r, 300));
    }
  } finally {
    page.style.zoom = z;
    page.querySelectorAll("[data-path]").forEach((n) => n.setAttribute("contenteditable", "true"));
  }
};
</script>`;

/** 글자 고치기용 HTML 한 파일로 받는다. */
export async function exportHtml(page: HTMLElement, fileName: string) {
  const copy = page.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(".dp-tools").forEach((n) => n.remove());
  copy.style.removeProperty("zoom");
  copy.querySelectorAll<HTMLElement>("[data-path]").forEach((n) => { n.setAttribute("contenteditable", "true"); n.removeAttribute("data-orig"); });
  for (const img of copy.querySelectorAll("img")) {
    const data = await dataUrl(img.currentSrc || img.src);
    if (data) img.src = data;
  }
  // 상세페이지 모양(.dp 로 시작하는 규칙)만 가져온다
  const css = [...document.styleSheets].flatMap((sh) => {
    try { return [...sh.cssRules]; } catch { return []; }
  }).filter((r) => r instanceof CSSStyleRule && /\.dp\b/.test(r.selectorText) && !/dpwrap|dp-tools/.test(r.selectorText))
    .map((r) => r.cssText).join("\n");
  const html = `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${fileName}</title>
${FONT_LINKS.map((u) => `<link rel="stylesheet" href="${u}">`).join("\n")}
<style>
body { margin: 0; background: #e9ebee; font-family: "Pretendard Variable", Pretendard, sans-serif; }
#sp-bar { position: sticky; top: 0; z-index: 9; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 10px 14px; background: #1a1d21; color: #fff; font-size: 14px; }
#sp-bar span { opacity: .7; flex: 1; }
#sp-bar button { font: inherit; font-weight: 600; border: 0; border-radius: 8px; padding: 8px 12px; cursor: pointer; }
#sp-stage { margin: 0 auto; overflow: hidden; }
:root { --ck: ${getComputedStyle(document.documentElement).getPropertyValue("--ck")}; }
[contenteditable]:hover { outline: 2px dashed rgba(0, 0, 0, .25); outline-offset: 4px; }
${css}
</style></head>
<body>${BAR}<div id="sp-stage">${copy.outerHTML}</div>
${SCRIPT}
</body></html>`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  a.download = `${fileName}-edit.html`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
