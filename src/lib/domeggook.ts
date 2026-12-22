import { withSeller } from "./db";
import { decrypt, encrypt } from "./crypto";
import { normalizeCarrier } from "./order-sheet";
import { submitTracking } from "./orders";

// 도매꾹·도매매 공식 Private API(openapi.domeggook.com). 셀러가 자기 아이디로 권한을 신청해 승인받아야 한다.
// 실제 계정으로는 아직 확인 전이다.

type Session = { apiKey: string; id: string; sId: string; renew: number };
export class MallError extends Error {}

async function call(method: "GET" | "POST", params: Record<string, string>): Promise<any> {
  const q = new URLSearchParams({ om: "json", oe: "utf-8", ...params });
  const url = "https://www.domeggook.com/ssl/api/";
  const r = await fetch(method === "GET" ? `${url}?${q}` : url, { method, body: method === "POST" ? q : undefined, signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new MallError("도매꾹에 연결하지 못했어요. 잠시 후 다시 해 주세요"); });
  const j: any = await r.json().catch(() => null);
  if (!r.ok || !j) throw new MallError(`도매꾹이 답하지 않았어요 (${r.status})`);
  return j.domeggook ?? j;
}

// 오류 모양은 문서에 없어, 기다리던 값이 없으면 오류로 보고 문구가 있으면 같이 보여 준다.
const why = (d: any) => { const m = d?.errors?.message ?? d?.error?.message ?? d?.message; return typeof m === "string" ? `: ${m.slice(0, 150)}` : ""; };

/** 로그인해서 30일짜리 세션을 받는다. 비밀번호는 여기서 쓰고 버린다. */
export async function connectMall(sellerId: string, supplierId: string, c: { apiKey: string; id: string; pw: string; ip: string }) {
  if (!c.apiKey || !c.id || !c.pw) throw new Error("API 키, 도매꾹 아이디, 비밀번호를 모두 넣어 주세요");
  const d = await call("POST", { ver: "4.1", mode: "setLogin", aid: c.apiKey, id: c.id, pw: c.pw, loginKeep: "on", ip: c.ip, device: "Third Party" });
  if (!d.sId) throw new MallError(`도매꾹 로그인이 안 됐어요. 아이디와 Private API 승인을 확인해 주세요${why(d)}`);
  await save(sellerId, supplierId, { apiKey: c.apiKey, id: d.id ?? c.id, sId: d.sId, renew: Number(d.sIdRenewDate) || 0 });
}

const save = (sellerId: string, supplierId: string, s: Session) => withSeller(sellerId, (tx) => tx`
  update suppliers set mall_session_enc = ${encrypt(JSON.stringify(s))}, mall_error = null where id = ${supplierId} and connect_type = 'api'`);

export const disconnectMall = (sellerId: string, supplierId: string) =>
  withSeller(sellerId, (tx) => tx`update suppliers set mall_session_enc = null, mall_error = null where id = ${supplierId}`);

/** 도매꾹에 넣은 주문의 번호를 발주에 적는다. 적으면 발주서에 다시 안 담기고 송장을 알아서 가져온다. */
export async function setMallOrderNo(sellerId: string, poId: string, no: string) {
  if (!/^\d{4,20}$/.test(no)) throw new Error("도매꾹 주문번호는 숫자만 넣어 주세요");
  const r = await withSeller(sellerId, (tx) => tx`
    update purchase_orders po set mall_order_no = ${no}, mall_checked_at = null, sheet_sent_at = coalesce(po.sheet_sent_at, now())
    from suppliers s where po.id = ${poId} and s.id = po.supplier_id and s.connect_type = 'api' and po.status = 'sent'`)
    .catch((e) => { throw e.code === "23505" ? new Error("이미 다른 발주에 적은 주문번호예요") : e; });
  if (!r.count) throw new Error("송장을 기다리는 발주가 아니에요");
}

/**
 * 송장이 나왔는지 물어보고 나왔으면 판매처 등록까지 넘긴다. 도매꾹에 부담을 주지 않게 한 주문은 2시간에 한 번, 한 번에 50건까지.
 */
export async function pullMallTracking(sellerId: string) {
  const sups = await withSeller(sellerId, (tx) => tx`select id, mall_session_enc from suppliers where connect_type = 'api' and mall_session_enc is not null`);
  let done = 0;
  for (const sup of sups) {
    // 물어보기 전에 시각을 찍어 정기 실행이 겹쳐도 같은 주문을 두 번 묻지 않는다.
    const pos = await withSeller(sellerId, (tx) => tx`
      update purchase_orders set mall_checked_at = now() where id in (
        select id from purchase_orders where supplier_id = ${sup.id} and status = 'sent' and mall_order_no is not null
          and (mall_checked_at is null or mall_checked_at < now() - interval '2 hours')
        order by mall_checked_at nulls first limit 50 for update skip locked)
      returning id, mall_order_no`);
    if (!pos.length) continue;
    try {
      const s = JSON.parse(decrypt(sup.mall_session_enc)) as Session;
      const base = { aid: s.apiKey, id: s.id };
      const chk = await call("POST", { ver: "4.0", mode: "setLoginChk", ...base, sId: s.sId, loginKeep: "on", sIdRenewDate: String(s.renew) });
      if (!chk.sId) throw new MallError(`도매꾹 연결이 끝났어요. 다시 연결해 주세요${why(chk)}`);
      s.sId = chk.sId; s.renew = Number(chk.sIdRenewDate) || s.renew;
      await save(sellerId, sup.id, s);
      const problems: string[] = [];
      for (const po of pos) {
        const d = await call("GET", { ver: "4.1", mode: "getOrderView", ...base, sId: s.sId, for: "buy", no: po.mall_order_no });
        const o = Array.isArray(d.items) ? d.items[0] : d.items;
        if (!o) { problems.push(`${po.mall_order_no} 주문을 찾지 못했어요${why(d)}`); continue; }
        if (/^DENY/.test(o.statusMode ?? "") || /취소$/.test(o.status ?? "")) { problems.push(`${po.mall_order_no} 주문이 도매꾹에서 취소됐어요`); continue; }
        const num = String(o.delivery?.code ?? "").trim();
        if (!num) continue;
        const name = String(o.delivery?.companyName ?? ""), carrier = normalizeCarrier(name);
        if (!carrier) { problems.push(`${po.mall_order_no} 주문의 택배사 '${name}'는 직접 넣어 주세요`); continue; }
        try { await submitTracking(sellerId, po.id, carrier, num); done++; }
        catch (e) { problems.push(`${po.mall_order_no}: ${(e as Error).message}`); }
      }
      await setError(sellerId, sup.id, problems.length ? problems.slice(0, 3).join(" / ") : null);
    } catch (e) {
      if (!(e instanceof MallError)) console.error("도매꾹 송장 확인 실패", e);
      await setError(sellerId, sup.id, e instanceof MallError ? e.message : "송장을 확인하지 못했어요. 2시간 안에 다시 확인해요");
    }
  }
  return done;
}

const setError = (sellerId: string, supplierId: string, msg: string | null) =>
  withSeller(sellerId, (tx) => tx`update suppliers set mall_error = ${msg} where id = ${supplierId}`);
