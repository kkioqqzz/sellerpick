import { MallError, assertPrice, mallFetch, type MallAdapter, type MallItem } from "./mall-base";
import { parseProductHtml } from "./import-product";
import { normPhone } from "./order-sheet";

// 도매꾹·도매매 공식 Private API(openapi.domeggook.com, 주문서 생성 연동 가이드 4.3).
// 셀러가 자기 아이디로 권한을 신청해 승인받아야 한다. 실제 계정으로는 아직 확인 전이다.

type Creds = { apiKey: string; id: string; market: "supply" | "dome"; sId: string; renew: number };

async function call(method: "GET" | "POST", params: Record<string, string>): Promise<any> {
  const q = new URLSearchParams({ om: "json", oe: "utf-8", ie: "utf-8", ...params });
  const url = "https://www.domeggook.com/ssl/api/";
  const { status, j } = await mallFetch("도매꾹", method === "GET" ? `${url}?${q}` : url, { method, body: method === "POST" ? q : undefined });
  const e = j.errors ?? j.domeggook?.errors;
  // DB_INSERT_ERROR 는 일부가 주문됐을 수 있다고 가이드에 적혀 있다.
  if (e) throw Object.assign(new MallError(`도매꾹: ${e.dmessage ?? e.message ?? e.code}`, e.dcode === "DB_INSERT_ERROR"), { dcode: e.dcode });
  if (status >= 400) throw new MallError(`도매꾹이 답하지 않았어요 (${status})`, true);
  return j.domeggook ?? j;
}

const cut = (s: string, n: number) => [...s.replace(/[|\r\n]+/g, " ").trim()].slice(0, n).join("");

/** 하이픈이 있어야 받아 준다. 휴대전화(01x)와 안전번호(050x, 0707)만 된다. */
export function mobile(p: string) {
  const d = normPhone(p);
  const m = /^(01\d)(\d{3,4})(\d{4})$/.exec(d) ?? /^(050[2-7])(\d{3,4})(\d{4})$/.exec(d) ?? /^(050)(\d{4})(\d{4})$/.exec(d) ?? /^(070)(7\d{3})(\d{4})$/.exec(d);
  if (!m) throw new MallError("받는 분 휴대전화 번호가 없어 도매꾹에 넣을 수 없어요");
  return m.slice(1).join("-");
}

/** 도로명·지번 번호 뒤를 상세주소로 나눈다. 상세주소가 필수라 없으면 '-'. */
export function splitAddress(a: string): [string, string] {
  const s = a.replace(/\s+/g, " ").trim();
  const m = /^(.*?(?:로|길|동|리|가)\s?(?:\d+[가-힣]?길\s?)?(?:지하\s?|산\s?)?\d+(?:-\d+)?(?![\d가-힣]))[\s,]*(.*)$/.exec(s);
  return m ? [m[1], m[2] || "-"] : [s, "-"];
}

/** 수량별 값 "1+3800|20+3500" 에서 그 수량의 값. 그냥 숫자면 그대로. */
export function tier(v: unknown, qty: number): number | null {
  const rows = String(v ?? "").split("|").map((x) => x.split("+").map(Number));
  if (rows.length === 1 && rows[0].length === 1) return String(v ?? "").trim() && Number.isFinite(rows[0][0]) ? rows[0][0] : null;
  const hit = rows.filter(([from, won]) => from <= qty && Number.isFinite(won)).at(-1) ?? rows[0];
  return Number.isFinite(hit[1]) ? hit[1] : null;
}

// 섬이 대부분인 군·면. shortcut: 다리로 이어져 추가금이 없는 곳도 더해 한도를 넉넉히 볼 뿐이고, 실제 결제 금액은 도매꾹이 정한다. 도매꾹이 섬 목록을 주면 바꾼다.
const ISLANDS = /울릉군|옹진군|신안군|완도군|(욕지|한산|사량|삼산|옥도|위도|낙월|서도|조도)면/;

/** 상품상세정보 API(4.6) 답을 읽는다. */
export function readItem(d: any, market: Creds["market"]): MallItem {
  const deli = (market === "supply" && d.deli?.supply) || d.deli?.dome || {}, pay = deli.pay ?? d.deli?.pay;
  const stock = d.qty?.inventory == null ? null : Number(d.qty.inventory);
  // 주문옵션은 JSON 글자로 온다. data 의 키가 옵션코드(문서 '주문옵션 가격 확인').
  let so: any = null;
  try { so = typeof d.selectOpt === "string" ? JSON.parse(d.selectOpt || "null") : d.selectOpt; } catch { /* 옵션을 못 읽으면 옵션 없는 상품처럼 두고, 옵션코드가 틀리면 도매꾹이 거절한다 */ }
  const opts: Record<string, any> = so?.data ?? {}, combo = so?.type === "combination"; // 독립형은 재고(qty)를 안 쓰고 코드 모양도 문서에 없다
  const [on, add] = market === "supply" ? ["sup", "supPrice"] : ["dom", "domPrice"], hasOpts = Object.keys(opts).length > 0;
  return {
    selling: d.basis?.status === "판매중" && d.price?.[market] != null, stock,
    min: market === "dome" ? Number(d.qty?.domeMoq) || 1 : 1,
    codes: Object.keys(opts),
    unit: Number(d.qty?.[market === "supply" ? "supplyUnit" : "domeUnit"]) || 1,
    option: (code) => {
      if (!hasOpts) return { add: 0, stock: null };
      const o = opts[code];
      if (!o) return combo || !code ? null : { add: 0, stock: null };
      return Number(o.hid) === 0 && Number(o[on]) === 1 ? { add: Number(o[add]) || 0, stock: combo ? Number(o.qty) || 0 : null } : null;
    },
    extra: (r) => Number(/^63/.test(r.postCode) ? d.deli?.feeExtra?.jeju : ISLANDS.test(r.address) ? d.deli?.feeExtra?.islands : 0) || 0,
    price: (q) => tier(d.price?.[market], q),
    ship: (q) => {
      if (pay === "무료배송") return 0;
      if (deli.type === "수량별비례") { const [per, won] = String(deli.tbl ?? "").split("|")[0].split("+").map(Number); return per > 0 && won > 0 ? Math.ceil(q / per) * won : 0; }
      return (deli.type === "수량별차등" ? tier(deli.tbl, q) : Number(deli.fee)) || 0;
    },
  };
}

export const domeggook: MallAdapter<Creds> = {
  /** 로그인해서 30일짜리 세션을 받는다. 비밀번호는 여기서 쓰고 버린다. */
  async connect({ apiKey, id, pw, market, ip }) {
    if (!apiKey || !id || !pw) throw new Error("API 키, 아이디, 비밀번호를 모두 넣어 주세요");
    const d = await call("POST", { ver: "4.1", mode: "setLogin", aid: apiKey, id, pw, loginKeep: "on", ip, device: "Third Party" });
    if (!d.sId) throw new MallError("도매꾹 로그인이 안 됐어요. 아이디와 Private API 승인을 확인해 주세요");
    return { apiKey, id: d.id ?? id, market: market === "dome" ? "dome" : "supply", sId: d.sId, renew: Number(d.sIdRenewDate) || 0 };
  },

  async open(c) {
    const d = await call("POST", { ver: "4.0", mode: "setLoginChk", aid: c.apiKey, id: c.id, sId: c.sId, loginKeep: "on", sIdRenewDate: String(c.renew) });
    if (!d.sId) throw new MallError("도매꾹 연결이 끝났어요. 다시 연결해 주세요");
    return { ...c, sId: d.sId, renew: Number(d.sIdRenewDate) || c.renew };
  },

  item: async (c, code) => readItem(await call("GET", { ver: "4.6", mode: "getItemView", aid: c.apiKey, no: code }), c.market),

  /** 상세설명 사진은 공급사가 사용을 허락한 상품(license.usable)만 가져온다. */
  async draft(c, code) {
    const d = await call("GET", { ver: "4.6", mode: "getItemView", aid: c.apiKey, no: code }), html = String(d.desc?.contents?.item ?? "");
    const free = String(d.desc?.license?.usable) === "true", thumb = d.thumb?.original ?? d.thumb?.large;
    return {
      title: String(d.basis?.title ?? "").slice(0, 300), costKrw: readItem(d, c.market).price(Number(d.qty?.domeMoq) || 1),
      images: free ? [...new Set([thumb, ...parseProductHtml(html, "https://www.domeggook.com/").images].filter(Boolean))].slice(0, 20) : [],
      text: html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 5000),
    };
  },

  async order(c, l, max) {
    if (!/^\d+$/.test(l.code)) throw new MallError("상품에 도매꾹 상품번호(숫자)를 넣어 주세요");
    if (l.option && !/^\d{2}(_\d{2})*$/.test(l.option)) throw new MallError("도매꾹 옵션코드는 01 이나 01_03 처럼 넣어 주세요");
    const r = l.recipient, [a1, a2] = splitAddress(r.address);
    if (!/^\d{5}$/.test(r.postCode)) throw new MallError("받는 분 우편번호 5자리가 필요해요");
    // 이름이 잘리면 배송이 틀어질 수 있는 주소만 막고, 나머지 글은 가이드의 최대 길이로 자른다.
    if (a1.length > 200 || a2.length > 200) throw new MallError("받는 분 주소가 너무 길어요");
    const phone = mobile(r.phone);
    // 여기까진 주문이 안 들어가서, 조회가 끊겨도 다시 넣을 수 있다.
    const it = await this.item!(c, l.code).catch((e) => { throw new MallError((e as Error).message); });
    if (!it.selling) throw new MallError("도매꾹에서 팔지 않는 상품이에요");
    if (it.stock != null && it.stock < l.qty) throw new MallError(`도매꾹 재고가 ${it.stock}개뿐이에요`);
    if (l.qty < it.min) throw new MallError(`도매꾹에서 ${it.min}개부터 살 수 있는 상품이에요`);
    if (l.qty % it.unit) throw new MallError(`도매꾹에서 ${it.unit}개 단위로만 살 수 있는 상품이에요`);
    // 옵션이 하나뿐이면 고를 것이 없다. 여럿인데 안 고르고 넣으면 첫 옵션(00)이 배송돼 버린다.
    const code = l.option || (it.codes.length === 1 ? it.codes[0] : ""), opt = it.option(code);
    if (!opt) throw new MallError(l.option ? `도매꾹에서 옵션 ${l.option}을 팔지 않아요. 옵션을 다시 이어 주세요` : "도매꾹 옵션이 있는 상품이에요. 옵션코드를 이어 주세요");
    if (opt.stock != null && opt.stock < l.qty) throw new MallError(`도매꾹 옵션 재고가 ${opt.stock}개뿐이에요`);
    const each = it.price(l.qty);
    if (each == null) throw new MallError("도매꾹에서 상품값을 확인하지 못했어요");
    assertPrice("도매꾹", (each + opt.add) * l.qty, it.ship(l.qty) + it.extra(r), max);
    const send = (who: "P" | "S") => call("POST", {
      ver: "4.3", mode: "setOrder", aid: c.apiKey, id: c.id, sId: c.sId, receipt: "0", notify: "false", market: c.market,
      [`item[${l.code}]`]: `${c.market}||${who}||${code || "00"}|${l.qty}||${cut(l.orderNo, 256)}||${cut(r.memo ?? "", 256)}`,
      deliinfo: [cut(r.name, 20), "", r.postCode, cut(a1, 200), cut(a2, 200), phone, "", cut(l.shop, 16)].join("|"),
    });
    // 배송비 방식은 상품마다 정해져 있고 틀리면 주문 없이 오류만 온다. 선결제가 아니면 무료배송으로. 착불은 고객이 돈을 내게 되어 넣지 않는다.
    const d = await send("P").catch((e) => { if (/WHO_ERROR$/.test(e.dcode ?? "")) return send("S"); throw e; });
    const o = Array.isArray(d.order) ? d.order[0] : d.order;
    if (d.result !== "SUCCESS" || !o?.orderNo) throw new MallError("도매꾹이 주문번호를 주지 않았어요", true);
    return String(o.orderNo).replace(/^OR/i, "");
  },

  async track(c, no) {
    const d = await call("GET", { ver: "4.1", mode: "getOrderView", aid: c.apiKey, id: c.id, sId: c.sId, for: "buy", no: no.replace(/^OR/i, "") }); // 숫자만 받는다
    const o = Array.isArray(d.items) ? d.items[0] : d.items;
    if (!o) throw new MallError("도매꾹에서 주문을 찾지 못했어요");
    return {
      canceled: /^DENY/.test(o.statusMode ?? "") || /취소$/.test(o.status ?? ""),
      carrier: String(o.delivery?.companyName ?? ""), num: String(o.delivery?.code ?? "").trim(),
    };
  },
};
