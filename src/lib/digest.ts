import { sql, withSeller } from "./db";
import { sendMail } from "./mailer";
import { kstDay, kstIso } from "./market-base";
import { listOrders, shipUrgency } from "./orders";
import { unreadHandoffs } from "./cs";

/** 셀러가 오늘 손대야 할 것들. 없으면 빈 목록. */
export async function digestLines(sellerId: string): Promise<string[]> {
  const orders = (await listOrders(sellerId)).filter((o) => !o.is_test);
  const n = (f: (o: (typeof orders)[number]) => unknown) => orders.filter(f).length;
  const [handoffs, [x]] = await Promise.all([unreadHandoffs(sellerId), withSeller(sellerId, (tx) => tx`
    select (select count(*) from purchase_orders where alert is not null)::int as alerts,
      (select count(*) from purchase_orders po join orders o on o.id = po.order_id where po.status = 'sent' and po.sheet_sent_at is null and po.sent_at < now() - interval '2 hours'
        and not o.is_test and (o.claim_at is null or o.claim_done_at is not null))::int as unsent,
      (select count(*) from purchase_orders where status = 'sent' and mall_note is not null)::int as stuck,
      (select string_agg(last_sync_error, ' / ') from store_connections where not test_mode) as sync,
      (select count(*) from products where mall_alert is not null)::int as mall`)]);
  return ([
    [n((o) => shipUrgency(o) === "late"), "발송 기한이 지난 주문"],
    [n((o) => shipUrgency(o) === "soon"), "24시간 안에 보내야 하는 주문"],
    [x.alerts, "공급처에 취소·수량 변경을 알려야 하는 발주"],
    [n((o) => o.claim_at && !o.claim_done_at), "취소·반품·교환 요청"],
    [n((o) => o.po_status === "push_failed"), "판매처에 송장이 안 들어간 주문"],
    [n((o) => o.status === "new"), "공급처를 안 정한 주문"],
    [x.unsent, "아직 공급처에 안 보낸 발주"],
    [x.stuck, "도매몰 주문을 확인해야 하는 발주"],
    [handoffs, "답을 기다리는 고객 상담"],
    [x.mall, "도매몰에서 품절되거나 값이 오른 상품"],
  ] as [number, string][]).filter(([c]) => c > 0).map(([c, t]) => `${t} ${c}건`).concat(x.sync ? [`주문 수집에 문제가 있어요: ${x.sync}`] : []);
}

/** 한국 시각 아침 9시대에 하루 한 번, 할 일이 있을 때만 메일로 알린다. 보낸 날을 먼저 찍어 두 번 가지 않게 한다. */
export async function sendDigest(sellerId: string, now = new Date()) {
  const hour = Number(kstIso(now).slice(11, 13));
  if (!process.env.SMTP_URL || hour < 9 || hour >= 12) return false;
  const lines = await digestLines(sellerId);
  if (!lines.length) return false;
  const day = kstDay(now);
  const [s] = await sql`update sellers set last_digest_on = ${day} where id = ${sellerId} and email_verified_at is not null and last_digest_on is distinct from ${day}::date returning email`;
  if (!s) return false;
  return sendMail({
    to: s.email, subject: `[셀러픽] 오늘 확인할 일 ${lines.length}가지`,
    text: `${lines.map((l) => `· ${l}`).join("\n")}\n\n${process.env.APP_URL ?? ""}/orders\n\n발송이 늦어지면 판매처에서 벌점을 받을 수 있어요. 못 보내는 주문은 주문 화면에서 발송지연으로 미뤄 주세요.`,
  });
}
