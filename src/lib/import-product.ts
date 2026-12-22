import { safeFetch } from "./safe-fetch";

export type ProductDraft = { title: string; priceKrw: number | null; images: string[]; text: string };

const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&");

const meta = (html: string, prop: string) => {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, "i");
  return decode(html.match(re)?.[0].match(/content=["']([^"']*)["']/i)?.[1] ?? "").trim();
};

const toPrice = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

/** 공급사 상품 페이지 HTML에서 이름·가격·이미지·설명을 뽑는다. 못 뽑은 건 셀러가 화면에서 채운다. */
export function parseProductHtml(html: string, pageUrl: string): ProductDraft {
  let title = "", priceKrw: number | null = null, images: string[] = [], text = "";

  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const nodes = [JSON.parse(m[1])].flat().flatMap((n) => n?.["@graph"] ?? [n]);
      const p = nodes.find((n) => [n?.["@type"]].flat().includes("Product"));
      if (!p) continue;
      title ||= p.name ?? "";
      text ||= p.description ?? "";
      images.push(...[p.image].flat().map((i) => (typeof i === "string" ? i : i?.url)).filter(Boolean));
      const offer = [p.offers].flat()[0];
      priceKrw ??= toPrice(offer?.price ?? offer?.lowPrice);
    } catch { /* 깨진 JSON-LD는 건너뜀 */ }
  }

  title ||= meta(html, "og:title") || decode(html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? "").trim();
  text ||= meta(html, "og:description") || meta(html, "description");
  priceKrw ??= toPrice(meta(html, "product:price:amount") || meta(html, "og:price:amount"));
  const og = meta(html, "og:image");
  if (og) images.unshift(og);
  for (const m of html.matchAll(/<img[^>]+(?:ec-data-src|data-src|src)=["']([^"']+)["']/gi)) images.push(decode(m[1]));

  const abs = images.flatMap((i) => { try { return [new URL(i, pageUrl).href]; } catch { return []; } })
    .filter((u) => /^https?:/.test(u) && !/\.(svg|gif)(\?|$)|sprite|icon|logo|blank|\/(ico|btn)_|banner|facebook\.com\/tr/i.test(u));
  return { title: title.slice(0, 300), priceKrw, images: [...new Set(abs)].slice(0, 20), text: text.slice(0, 5000) };
}

/** 도매꾹·도매매 상품 페이지. 약관이 사이트 스크래핑을 금지해서 공식 API(domeggook.ts draft)로만 읽는다. */
export const isDomeggook = (url: string) => { try { return /(^|\.)domeggook\.com$/i.test(new URL(url).hostname); } catch { return false; } };

export async function importFromUrl(url: string): Promise<ProductDraft & { url: string }> {
  if (isDomeggook(url)) throw new Error("도매꾹은 상품 페이지를 자동으로 읽는 것을 막고 있어요. 공급처 화면에서 도매꾹을 연결하면 링크로 가져올 수 있어요. 지금은 직접 입력해 주세요");
  const page = await safeFetch(url);
  if (!/html/i.test(page.type)) throw new Error("상품 페이지 주소가 아니에요");
  const charset = page.type.match(/charset=([\w-]+)/i)?.[1] ?? page.body.toString("latin1").match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
  let html: string;
  try { html = new TextDecoder(charset).decode(page.body); } catch { html = page.body.toString("utf8"); }
  return { ...parseProductHtml(html, page.url), url: page.url };
}
