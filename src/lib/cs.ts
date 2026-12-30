import crypto from "node:crypto";
import { sql, withSeller } from "./db";
import { decrypt, sha256 } from "./crypto";
import { PLANS } from "./plans";
import { sellerPlan } from "./products";
import { botAnswer, type ShopInfo } from "./cs-bot";

export type CsSettings = ShopInfo & { enabled: boolean; public_slug: string };
export type CsMessage = { id: string; role: "customer" | "bot" | "seller"; body: string; created_at: Date };
export type CsConversation = {
  id: string; status: "bot" | "handoff" | "closed"; handoff_reason: string | null; seller_unread: boolean;
  updated_at: Date; last_body: string | null;
};

const HANDOFF_TEXT = "담당자에게 연결해 드릴게요. 답이 오면 이 화면에 보여요.";

export async function getCsSettings(sellerId: string): Promise<CsSettings> {
  return withSeller(sellerId, async (tx) => {
    const [s] = await tx<CsSettings[]>`
      insert into cs_settings (seller_id) values (${sellerId}) on conflict (seller_id) do update set seller_id = excluded.seller_id
      returning *`;
    return s;
  });
}

export async function saveCsSettings(sellerId: string, f: ShopInfo & { enabled: boolean }) {
  if (f.enabled && (!f.shipping_info.trim() || !f.return_policy.trim()))
    throw new Error("상담봇을 켜려면 배송 안내와 교환·반품 안내를 먼저 적어 주세요");
  await getCsSettings(sellerId);
  await withSeller(sellerId, (tx) => tx`
    update cs_settings set enabled = ${f.enabled}, store_name = ${f.store_name}, shipping_info = ${f.shipping_info},
      return_policy = ${f.return_policy}, hours = ${f.hours}, extra_faq = ${f.extra_faq}, updated_at = now()
    where seller_id = ${sellerId}`);
}

/** 공개 상담 화면용: 링크 주소(slug)로 가게를 찾는다. 로그인 없는 경로라 앱 권한 밖에서 slug 하나로만 찾는다. */
export async function shopBySlug(slug: string) {
  if (!/^[0-9a-f]{18}$/.test(slug)) return null;
  const [s] = await sql<(CsSettings & { seller_id: string })[]>`select * from cs_settings where public_slug = ${slug} and enabled`;
  return s ?? null;
}

export async function visitorConversation(sellerId: string, token: string | undefined) {
  if (!token) return null;
  return withSeller(sellerId, async (tx) => {
    const [c] = await tx`select id, status from cs_conversations where visitor_token_hash = ${sha256(token)}`;
    if (!c) return null;
    const msgs = await tx<CsMessage[]>`select id, role, body, created_at from cs_messages where conversation_id = ${c.id} order by id`;
    return { id: c.id as string, status: c.status as string, messages: msgs };
  });
}

// 주문번호와 받는 분 연락처 끝 4자리가 둘 다 맞을 때만 주문 상태를 알려 준다(주소·이름은 안 알려 줌).
async function lookupOrder(sellerId: string, text: string): Promise<string | null> {
  const sns = text.match(/(PO-)?\d{3}-\d{8,}|TEST-(PO-)?\d+|(?<!\d)\d{10,20}(?!\d)/g); // 테무·쿠팡·스마트스토어 주문번호
  const last4s = text.match(/(?<!\d)\d{4}(?!\d)/g);
  if (!sns || !last4s) return null;
  const rows = await withSeller(sellerId, (tx) => tx`
    select o.temu_order_sn, o.goods_name, o.status, o.recipient_enc, o.cancel_reason, po.status as po_status, po.carrier, po.tracking_number
    from orders o left join purchase_orders po on po.order_id = o.id
    where (o.temu_order_sn = any(${sns}) or o.temu_parent_order_sn = any(${sns})) and o.recipient_purged_at is null`);
  const ok = rows.filter((r) => last4s.includes(JSON.parse(decrypt(r.recipient_enc)).phone.replace(/\D/g, "").slice(-4)));
  if (!ok.length) return "주문번호나 연락처 끝 4자리가 맞지 않아 조회하지 못함";
  return ok.map((r) => {
    const state = r.status === "canceled" ? `취소됨(${r.cancel_reason ?? ""})`
      : r.po_status === "pushed" || r.po_status === "shipped" || r.po_status === "push_failed" ? `발송됨, ${r.carrier} 송장 ${r.tracking_number}`
      : r.status === "ordered" ? "상품 준비 중(공급처에서 발송 전)" : "주문 확인 중";
    return `${r.temu_order_sn} ${r.goods_name}: ${state}`;
  }).join("\n");
}

/** 고객 메시지 하나를 받는다. 상담봇 상태면 AI가 답하고, 넘어간 상태면 셀러를 기다린다. 반환값은 새 방문자 토큰(처음일 때). */
export async function customerSays(sellerId: string, token: string | undefined, body: string): Promise<string | undefined> {
  body = body.trim().slice(0, 1000);
  if (!body) throw new Error("메시지를 적어 주세요");
  let newToken: string | undefined;
  const conv = await withSeller(sellerId, async (tx) => {
    let [c] = token ? await tx`select id, status from cs_conversations where visitor_token_hash = ${sha256(token)}` : [];
    if (!c) {
      newToken = crypto.randomBytes(24).toString("base64url");
      [c] = await tx`insert into cs_conversations (seller_id, visitor_token_hash) values (${sellerId}, ${sha256(newToken)}) returning id, status`;
    }
    const [{ n }] = await tx`select count(*)::int as n from cs_messages where conversation_id = ${c.id} and created_at > now() - interval '1 hour'`;
    if (n >= 60) throw new Error("메시지가 너무 많아요. 잠시 뒤에 다시 보내 주세요");
    await tx`insert into cs_messages (seller_id, conversation_id, role, body) values (${sellerId}, ${c.id}, 'customer', ${body})`;
    await tx`update cs_conversations set status = case when status = 'closed' then 'bot' else status end,
      seller_unread = (status <> 'bot' or seller_unread), updated_at = now() where id = ${c.id}`;
    return (await tx`select id, status from cs_conversations where id = ${c.id}`)[0];
  });
  if (conv.status === "bot") await botTurn(sellerId, conv.id);
  return newToken;
}

async function botTurn(sellerId: string, convId: string) {
  const say = (role: "bot", text: string, handoff?: string) => withSeller(sellerId, async (tx) => {
    await tx`insert into cs_messages (seller_id, conversation_id, role, body) values (${sellerId}, ${convId}, ${role}, ${text})`;
    if (handoff) await tx`update cs_conversations set status = 'handoff', handoff_reason = ${handoff}, seller_unread = true, updated_at = now() where id = ${convId}`;
  });
  // AI 답은 크레딧 없이 요금제에 들어 있다. 요금제별 한 달 한도만 둔다.
  const [used] = await withSeller(sellerId, (tx) => tx`select count(*)::int as n from cs_messages where role = 'bot'
    and created_at >= date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'`);
  const limit = PLANS[await sellerPlan(sellerId)].csAnswers;
  if (used.n >= limit) return say("bot", HANDOFF_TEXT, `이번 달 AI 상담 ${limit.toLocaleString("ko-KR")}번을 다 씀`);
  const [shop, history] = await withSeller(sellerId, async (tx) => [
    (await tx<ShopInfo[]>`select * from cs_settings where seller_id = ${sellerId}`)[0],
    await tx<CsMessage[]>`select role, body from cs_messages where conversation_id = ${convId} order by id`,
  ] as const);
  try {
    const order = await lookupOrder(sellerId, history.filter((m) => m.role === "customer").map((m) => m.body).join("\n"));
    const r = await botAnswer(shop, order, history);
    await say("bot", r.handoff ? `${r.answer}\n${HANDOFF_TEXT}` : r.answer, r.handoff ? r.handoffReason || "AI가 넘김" : undefined);
  } catch (e) {
    console.error("상담봇 실패", e);
    await say("bot", HANDOFF_TEXT, "AI 연결 오류");
  }
}

export const listConversations = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx<CsConversation[]>`
    select c.id, c.status, c.handoff_reason, c.seller_unread, c.updated_at,
      (select body from cs_messages m where m.conversation_id = c.id and m.role = 'customer' order by id desc limit 1) as last_body
    from cs_conversations c order by (c.status = 'handoff') desc, c.updated_at desc limit 200`);

export async function getConversation(sellerId: string, id: string) {
  return withSeller(sellerId, async (tx) => {
    const [c] = await tx`update cs_conversations set seller_unread = false where id = ${id} returning id, status, handoff_reason`;
    if (!c) return null;
    const msgs = await tx<CsMessage[]>`select id, role, body, created_at from cs_messages where conversation_id = ${id} order by id`;
    return { ...(c as { id: string; status: string; handoff_reason: string | null }), messages: msgs };
  });
}

export async function sellerReply(sellerId: string, id: string, body: string, close: boolean) {
  body = body.trim().slice(0, 2000);
  await withSeller(sellerId, async (tx) => {
    const [c] = await tx`select id from cs_conversations where id = ${id}`;
    if (!c) throw new Error("대화를 찾을 수 없어요");
    if (body) await tx`insert into cs_messages (seller_id, conversation_id, role, body) values (${sellerId}, ${id}, 'seller', ${body})`;
    // 셀러가 답하면 이 대화는 셀러가 계속 맡는다. 끝내기를 누르면 다음 질문부터 다시 상담봇이 받는다.
    await tx`update cs_conversations set status = ${close ? "closed" : "handoff"}, seller_unread = false, updated_at = now() where id = ${id}`;
  });
}

export const unreadHandoffs = (sellerId: string) =>
  withSeller(sellerId, async (tx) => (await tx`select count(*)::int as n from cs_conversations where status = 'handoff' and seller_unread`)[0].n as number);
