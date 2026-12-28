import crypto from "node:crypto";
import { sql, withSeller } from "./db";
import { decrypt, encrypt, sha256 } from "./crypto";
import type { Mall } from "./mall-base";

export type ConnectType = "api" | "email" | "link";
export const CONNECT_TYPES: Record<ConnectType, string> = {
  link: "공급사 전용 링크",
  email: "이메일 발주서",
  api: "도매몰 자동 주문",
};

export type Supplier = {
  id: string; name: string; connect_type: ConnectType; contact_email: string | null; contact_phone: string | null; memo: string;
  link_token_enc: string | null; open_count: number; unpaid_krw: number;
  trusted: boolean; deposit_krw: number; claims_krw: number;
  order_times: string[] | null; ship_fee_krw: number;
  mall: Mall | null; mall_session_enc: string | null; mall_error: string | null;
};

const newToken = () => {
  const token = crypto.randomBytes(24).toString("base64url");
  return { token, hash: sha256(token), enc: encrypt(token) };
};

export const linkUrl = (s: Pick<Supplier, "link_token_enc">) =>
  s.link_token_enc ? `${process.env.APP_URL ?? "http://localhost:3000"}/s/${decrypt(s.link_token_enc)}` : null;

export const listSuppliers = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx<Supplier[]>`
    select s.*,
      count(po.id) filter (where po.status = 'sent')::int as open_count,
      coalesce(sum(po.cost_krw) filter (where po.status in ('shipped', 'pushed', 'push_failed') and po.payout_id is null), 0)::int as unpaid_krw,
      ((select coalesce(sum(amount_krw), 0) from supplier_deposits d where d.supplier_id = s.id)
        - (select coalesce(sum(amount_krw), 0) from payouts p where p.supplier_id = s.id and p.method = 'deposit'))::int as deposit_krw,
      (select coalesce(sum(amount_krw), 0) from supplier_claims c where c.supplier_id = s.id and c.status = 'open')::int as claims_krw
    from suppliers s left join purchase_orders po on po.supplier_id = s.id
    group by s.id order by s.created_at`);

export const getSupplier = async (sellerId: string, id: string) =>
  (await listSuppliers(sellerId)).find((s) => s.id === id) ?? null;

export async function createSupplier(sellerId: string, f: { name: string; connectType: ConnectType; email: string | null; memo: string }) {
  if (f.connectType === "email" && !f.email) throw new Error("이메일 발주서 공급사는 이메일 주소가 필요해요");
  const t = newToken();
  return withSeller(sellerId, async (tx) => (await tx`
    insert into suppliers (seller_id, name, connect_type, contact_email, memo, link_token_hash, link_token_enc)
    values (${sellerId}, ${f.name}, ${f.connectType}, ${f.email}, ${f.memo}, ${t.hash}, ${t.enc}) returning id`)[0].id as string);
}

/** 발주 메일 주소(쉼표로 여러 개), 알림톡 받을 휴대폰,  이 공급처만의 발주 시각(null 이면 전체 설정). */
export async function setSupplierMail(sellerId: string, id: string, emails: string, times: string[] | null, phone = "") {
  const list = emails.split(/[,;\s]+/).filter(Boolean);
  if (list.length > 5) throw new Error("메일 주소는 5개까지 넣을 수 있어요");
  if (list.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) throw new Error("이메일을 확인해 주세요");
  const tel = phone.replace(/\D/g, "");
  if (tel && !/^01[016789]\d{7,8}$/.test(tel)) throw new Error("휴대폰 번호를 확인해 주세요 (010으로 시작)");
  await withSeller(sellerId, async (tx) => {
    const [s] = await tx`select connect_type from suppliers where id = ${id}`;
    if (s?.connect_type === "email" && !list.length) throw new Error("이메일 발주서 공급사는 이메일 주소가 필요해요");
    await tx`update suppliers set contact_email = ${list.join(", ") || null}, contact_phone = ${tel || null}, order_times = ${times}, last_scheduled_at = now() where id = ${id}`;
  });
}

/** 공급처가 주문마다 받는 배송비. 다음 발주부터 붙는다. */
export async function setShipFee(sellerId: string, id: string, won: number) {
  if (won > 100_000) throw new Error("배송비를 확인해 주세요");
  await withSeller(sellerId, (tx) => tx`update suppliers set ship_fee_krw = ${won} where id = ${id}`);
}

export async function rotateLink(sellerId: string, id: string) {
  const t = newToken();
  await withSeller(sellerId, (tx) => tx`update suppliers set link_token_hash = ${t.hash}, link_token_enc = ${t.enc} where id = ${id}`);
}

/** 공급사 전용 링크의 토큰으로 공급사를 찾는다. 셀러 로그인이 없는 경로라 앱 권한 밖에서 토큰 하나로만 찾는다. */
export async function supplierByToken(token: string) {
  if (!/^[\w-]{20,64}$/.test(token)) return null;
  const [s] = await sql<{ id: string; seller_id: string; name: string }[]>`
    select id, seller_id, name from suppliers where link_token_hash = ${sha256(token)}`;
  return s ?? null;
}
