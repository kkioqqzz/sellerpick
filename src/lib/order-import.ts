import { withSeller } from "./db";
import { hasFeature, type PlanId } from "./plans";
import { kstDate, kstDay } from "./market-base";
import { insertOrder, runAutoOrder } from "./orders";
import { buildSheet, findHeader, guessColumns, normPhone, readBook, type Column, type Field, type SheetRow, type Template } from "./order-sheet";

// API로 못 붙이는 판매처(스마트스토어·롯데온·SSG·오늘의집·개인 쇼핑몰 …): 관리자 화면에서 받은 주문 엑셀을 넣고, 송장 파일을 받아 다시 올린다.

export type ImportResult = { added: number; same: number; problems: { line: number; reason: string }[] };
type Line = { line: number; orderNo: string; goods: string; option: string; code: string; qty: number; date: Date | null; shipBy: Date | null; name: string; phone: string; zip: string; addr: string; memo: string };

/** 주문 파일에서 주문 줄을 뽑는다. 취소·반품 줄은 뺀다. */
export function parseOrders(sheets: { rows: string[][] }[]) {
  const sheet = sheets.find((s) => findHeader(s.rows, 4) >= 0);
  const hi = sheet ? findHeader(sheet.rows, 4) : -1;
  const cols = sheet ? guessColumns(sheet.rows[hi]) : [];
  const at = (f: Field) => cols.findIndex((c) => c.f === f);
  const missing = (["orderNo", "goods", "name", "phone", "addr"] as const).filter((f) => at(f) < 0);
  if (!sheet || missing.length) {
    const names = { orderNo: "주문번호", goods: "상품명", name: "받는분", phone: "연락처", addr: "주소" };
    throw new Error(`주문 파일에서 ${(sheet ? missing : (Object.keys(names) as (keyof typeof names)[])).map((f) => names[f]).join("·")} 칸을 못 찾았어요`);
  }
  // 주소가 기본·상세 두 칸으로 나뉜 파일이 많다.
  const detail = cols.findIndex((c, i) => i !== at("addr") && /(상세|나머지)\s*(주소|배송지)|주소\s*2/.test(c.h));
  const dueAt = cols.findIndex((c) => /발송\s*기한/.test(c.h));
  const state = cols.map((c, i) => [c, i] as [Column, number]).filter(([c]) => /상태|클레임/.test(c.h)).map(([, i]) => i);
  const lines: Line[] = [], problems: ImportResult["problems"] = [];
  sheet.rows.slice(hi + 1).forEach((r, i) => {
    const v = (f: Field) => (at(f) >= 0 ? (r[at(f)] ?? "").trim() : "");
    const line = hi + i + 2, orderNo = v("orderNo");
    if (!orderNo && !v("addr")) return; // 빈 줄·합계 줄
    if (state.some((k) => /취소|반품|환불/.test(r[k] ?? ""))) return;
    const extra = detail >= 0 ? (r[detail] ?? "").trim() : "";
    const addr = extra && !v("addr").includes(extra) ? `${v("addr")} ${extra}` : v("addr");
    const l: Line = {
      line, orderNo, goods: v("goods"), option: v("option"), code: v("code"), qty: Number(v("qty").replace(/,/g, "") || 1), date: kstDate(v("orderDate")), shipBy: dueAt >= 0 ? kstDate((r[dueAt] ?? "").trim()) : null,
      name: v("name"), phone: normPhone(v("phone")), zip: v("zip"), addr, memo: v("memo"),
    };
    const bad = !orderNo ? "주문번호가 비어 있음" : /^\d(\.\d+)?e\+?\d+$/i.test(orderNo) ? "주문번호가 6.01E+11처럼 잘렸음(엑셀에서 칸을 텍스트로)"
      : !l.goods ? "상품명이 비어 있음" : !l.name || !l.phone || !l.addr ? "받는분·연락처·주소 중 빈칸이 있음"
      : !Number.isInteger(l.qty) || l.qty < 1 ? "수량이 이상함" : null;
    if (bad) problems.push({ line, reason: bad }); else lines.push(l);
  });
  return { lines, problems };
}

/**
 * 주문 엑셀 넣기. 같은 파일을 다시 올려도 같은 주문(주문번호+상품+옵션)은 한 번만 들어간다.
 * 주문번호 하나에 상품이 여럿이면 뒤에 -2, -3 을 붙여 상품마다 따로 발주한다.
 */
export async function importOrders(sellerId: string, plan: PlanId, mall: string, buf: Buffer, filename: string, password = ""): Promise<ImportResult> {
  if (!hasFeature(plan, "orderSync")) throw new Error("주문 넣기는 스탠다드 요금제부터 쓸 수 있어요");
  if (!mall) throw new Error("판매처 이름을 적어 주세요");
  const { lines, problems } = parseOrders((await readBook(buf, filename, password)).sheets);
  if (!lines.length && !problems.length) throw new Error("파일에 넣을 주문이 없어요");
  if (lines.length > 2000) throw new Error("한 번에 2,000줄까지 올릴 수 있어요");
  let added = 0, same = 0;
  await withSeller(sellerId, async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"import:" + sellerId}))`;
    const old = await tx<{ sn: string; parent: string; goods_name: string; spec: string; mall: string }[]>`
      select temu_order_sn as sn, temu_parent_order_sn as parent, goods_name, spec, market_ref->>'mall' as mall from orders
      where platform = 'file' and temu_parent_order_sn = any(${lines.map((l) => l.orderNo)}::text[])`;
    const key = (m: string, no: string, goods: string, option: string) => [m, no, goods, option].join("\u0001");
    const seen = new Set(old.map((o) => key(o.mall, o.parent, o.goods_name, o.spec)));
    const used = new Set(old.map((o) => o.sn));
    const merged = new Map<string, Line>();
    for (const l of lines) {
      const k = key(mall, l.orderNo, l.goods, l.option || "기본"), m = merged.get(k);
      if (m) m.qty += l.qty; else merged.set(k, { ...l });
    }
    for (const [k, l] of merged) {
      if (seen.has(k)) { same++; continue; }
      let sn = l.orderNo;
      for (let n = 2; used.has(sn); n++) sn = `${l.orderNo}-${n}`;
      used.add(sn);
      added += await insertOrder(tx, sellerId, "file", {
        parentOrderSn: l.orderNo, orderSn: sn, goodsId: `${mall}:${l.code || l.goods}`, skuId: null, productId: null, goodsName: l.goods, spec: l.option || "기본",
        quantity: l.qty, isTest: false, orderedAt: l.date ?? new Date(), shipBy: l.shipBy, ref: { mall },
        recipient: { name: l.name, phone: l.phone, postCode: l.zip, address: l.addr, memo: l.memo || undefined },
      });
    }
  });
  if (added) await runAutoOrder(sellerId, plan);
  return { added, same, problems };
}

/** 엑셀로 넣은 주문 중 송장이 나온 것: 판매처별로 아직 안 내보낸 건수. */
export const trackingExports = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx<{ mall: string; fresh: number }[]>`
    select o.market_ref->>'mall' as mall, count(*) filter (where po.status = 'shipped')::int as fresh
    from orders o join purchase_orders po on po.order_id = o.id
    where o.platform = 'file' and (po.status = 'shipped' or (po.status = 'pushed' and po.pushed_at > now() - interval '7 days'))
    group by 1 order by 2 desc, 1`);

const TRACKING_SHEET: Template = { columns: ([["주문번호", "orderNo"], ["택배사", "carrier"], ["송장번호", "tracking"], ["상품명", "goods"], ["옵션", "option"], ["수량", "qty"], ["받는분", "name"]] as const).map(([h, f]) => ({ h, f })) };

export const SMARTSTORE = "스마트스토어";
export const isSmartstore = (mall: string) => /스마트\s*스토어|네이버|naver/i.test(mall);
// 스마트스토어센터 '엑셀 일괄발송' 양식: 시트 이름과 칸 순서까지 맞춰야 받아 준다. 주문번호 칸에는 상품주문번호가 들어 있다.
const SMARTSTORE_SHEET: Template = { sheet: "발송처리", columns: [{ h: "상품주문번호", f: "orderNo" }, { h: "배송방법", f: "memo" }, { h: "택배사", f: "carrier" }, { h: "송장번호", f: "tracking" }] };

/** 판매처 관리자 화면에 올릴 송장 파일. 새로 나온 송장만 담고 끝난 것으로 표시한다. 새것이 없으면 지난 7일 치를 다시 준다. */
export async function trackingSheet(sellerId: string, mall: string) {
  const rows = await withSeller(sellerId, async (tx) => {
    const pick = (status: string) => tx`
      select po.id, o.temu_parent_order_sn as no, po.carrier, po.tracking_number, o.goods_name, o.spec, o.quantity, o.recipient_masked
      from orders o join purchase_orders po on po.order_id = o.id
      where o.platform = 'file' and o.market_ref->>'mall' = ${mall} and po.status = ${status} and (${status} = 'shipped' or po.pushed_at > now() - interval '7 days')
      order by po.shipped_at for update of po`;
    const fresh = await pick("shipped");
    if (!fresh.length) return pick("pushed");
    await tx`update purchase_orders set status = 'pushed', pushed_at = now() where id = any(${fresh.map((r) => r.id)}::uuid[])`;
    return fresh;
  });
  const file = await buildSheet(isSmartstore(mall) ? SMARTSTORE_SHEET : TRACKING_SHEET, rows.map((r): SheetRow => ({
    orderNo: r.no, carrier: r.carrier, tracking: r.tracking_number, goods: r.goods_name, option: r.spec, qty: r.quantity, name: r.recipient_masked.split(" · ")[0], memo: "택배,등기,소포",
  })), "송장");
  return { count: rows.length, ...file, filename: `${mall}-송장-${kstDay(new Date())}-${rows.length}건.xlsx` };
}

const LEDGER: Template = { columns: ["발주일", "주문번호", "상품명", "옵션", "수량", "매입 금액", "상태", "택배사", "송장번호", "지급일"].map((h) => ({ h, f: null })) };
const PO_STATUS: Record<string, string> = { sent: "송장 대기", shipped: "발송", pushed: "발송", push_failed: "발송", canceled: "취소" };

/** 공급처 월별 매입 명세: 그달 발주 전체와 합계(취소 제외), 지급·미지급. */
export async function ledgerSheet(sellerId: string, supplierId: string, month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("달을 골라 주세요");
  const { name, rows } = await withSeller(sellerId, async (tx) => ({
    name: (await tx`select name from suppliers where id = ${supplierId}`)[0]?.name as string | undefined,
    rows: await tx`
      select po.sent_at, po.status, po.cost_krw, po.carrier, po.tracking_number, pay.paid_at, o.temu_order_sn, o.goods_name, o.spec, o.quantity
      from purchase_orders po join orders o on o.id = po.order_id left join payouts pay on pay.id = po.payout_id
      where po.supplier_id = ${supplierId} and to_char(po.sent_at at time zone 'Asia/Seoul', 'YYYY-MM') = ${month} order by po.sent_at`,
  }));
  if (!name) throw new Error("없는 공급처예요");
  const live = rows.filter((r) => r.status !== "canceled");
  const sum = (rs: typeof live) => rs.reduce((n, r) => n + r.cost_krw, 0);
  const total = sum(live), paid = sum(live.filter((r) => r.paid_at)), won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
  const body = rows.map((r) => [kstDay(r.sent_at), r.temu_order_sn, r.goods_name, r.spec, r.quantity, r.status === "canceled" ? 0 : r.cost_krw, PO_STATUS[r.status], r.carrier, r.tracking_number, r.paid_at ? kstDay(r.paid_at) : ""]);
  const file = await buildSheet({ ...LEDGER, pre: [[`${name} ${month} 매입 명세`], [`매입 ${won(total)}`, `지급 ${won(paid)}`, `미지급 ${won(total - paid)}`]] }, [], "매입 명세", body);
  return { count: rows.length, ...file, filename: `${name}-매입명세-${month}.xlsx` };
}
