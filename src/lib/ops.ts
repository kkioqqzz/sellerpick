import crypto from "node:crypto";
import { sql } from "./db";
import { decrypt, encrypt, hashPassword, sha256, verifyPassword } from "./crypto";
import { sendMail } from "./mailer";

// 운영에 필요한 것들: 비밀번호 재설정, 탈퇴, 매일 정리(요금제 기간·세션·고객 정보 보관 기간).

export const PII_KEEP_DAYS = 90; // 끝난 주문의 받는 분 정보 보관 기간(반품·교환 문의 대비)
export const CS_KEEP_DAYS = 365; // 끝난 상담 대화 보관 기간

/** 가입한 이메일이 맞는지 확인하는 메일. 이미 확인했으면 보내지 않는다. 링크에는 암호화한 셀러 id 와 이메일만 들어간다. */
export async function sendVerifyMail(sellerId: string) {
  const [s] = await sql`select email from sellers where id = ${sellerId} and email_verified_at is null`;
  if (!s) return;
  const token = encodeURIComponent(encrypt(JSON.stringify({ verify: sellerId, email: s.email })));
  await sendMail({
    to: s.email, subject: "[셀러픽] 이메일을 확인해 주세요",
    text: `아래 링크를 누르면 확인이 끝나고 상세페이지를 만들 수 있어요.\n${process.env.APP_URL ?? "http://localhost:3000"}/verify?token=${token}\n\n직접 가입하지 않았다면 이 메일은 무시해 주세요.`,
  });
}
export async function verifyEmail(token: string): Promise<boolean> {
  try {
    const { verify, email } = JSON.parse(decrypt(token));
    const r = await sql`update sellers set email_verified_at = coalesce(email_verified_at, now()) where id = ${verify} and email = ${email}`;
    return r.count > 0;
  } catch { return false; }
}

/** 재설정 메일을 보낸다. 가입 안 된 이메일이어도 같은 답을 해서 가입 여부를 알려 주지 않는다. */
export async function requestPasswordReset(email: string) {
  const [s] = await sql`select id from sellers where email = ${email.toLowerCase()}`;
  if (!s) return;
  // 1분 안에 또 누르면 메일을 다시 보내지 않는다(남의 메일함에 폭탄 보내기 방지).
  const [recent] = await sql`select 1 from password_resets where seller_id = ${s.id} and expires_at > now() + interval '59 minutes'`;
  if (recent) return;
  const token = crypto.randomBytes(32).toString("base64url");
  await sql`
    insert into password_resets (token_hash, seller_id, expires_at) values (${sha256(token)}, ${s.id}, now() + interval '1 hour')
    on conflict (seller_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at`;
  const url = `${process.env.APP_URL ?? "http://localhost:3000"}/reset?token=${token}`;
  const sent = await sendMail({
    to: email, subject: "[셀러픽] 비밀번호 다시 정하기",
    text: `아래 링크에서 새 비밀번호를 정해 주세요. 링크는 1시간 동안만 열려요.\n${url}\n\n직접 요청하지 않았다면 이 메일은 무시해 주세요.`,
  });
  if (!sent) console.warn("SMTP_URL 이 없어 재설정 메일을 못 보냈어요", email);
}

/** 링크의 토큰으로 비밀번호를 바꾸고, 모든 기기에서 로그아웃시킨다. */
export async function resetPassword(token: string, password: string): Promise<string> {
  if (password.length < 8) throw new Error("비밀번호는 8자 이상이에요");
  const hash = await hashPassword(password);
  return sql.begin(async (tx) => {
    const [r] = await tx`delete from password_resets where token_hash = ${sha256(token)} returning seller_id, expires_at`;
    if (!r || r.expires_at < new Date()) throw new Error("링크가 만료됐어요. 다시 요청해 주세요");
    await tx`update sellers set password_hash = ${hash}, email_verified_at = coalesce(email_verified_at, now()) where id = ${r.seller_id}`;
    await tx`delete from sessions where seller_id = ${r.seller_id}`;
    await tx`delete from login_failures where email = (select email from sellers where id = ${r.seller_id})`;
    return r.seller_id as string;
  }) as Promise<string>;
}

/** 탈퇴: 비밀번호를 한 번 더 확인하고 셀러의 모든 데이터를 지운다(되돌릴 수 없음). */
export async function deleteAccount(sellerId: string, password: string) {
  const [s] = await sql`select email, password_hash from sellers where id = ${sellerId}`;
  if (!s || !(await verifyPassword(password, s.password_hash))) throw new Error("비밀번호가 맞지 않아요");
  await sql.begin(async (tx) => {
    await tx`insert into deleted_accounts (email_hash) values (${sha256(s.email)}) on conflict do nothing`;
    await tx`delete from sellers where id = ${sellerId}`;
  });
}

/** 일하다 서버가 꺼져 30분 넘게 멈춘 것을 푼다: 받은 크레딧은 돌려주고, '올리는 중'인 상품은 다시 누를 수 있게 한다. */
export async function releaseStuck() {
  await sql`
    with r as (update credit_ledger set unfinished = false where unfinished and created_at < now() - interval '30 minutes' returning seller_id, delta, reason, ref_id)
    insert into credit_ledger (seller_id, delta, reason, ref_id, kind) select seller_id, -delta, reason || ' 중단 환불', ref_id, 'refund' from r`;
  await sql`
    update products set status = 'upload_failed', temu_error = '올리다가 끊겼어요. 테무에 이미 올라갔는지 확인한 뒤 다시 올려 주세요', updated_at = now()
    where status = 'uploading' and updated_at < now() - interval '30 minutes'`;
}

/** 매일 한 번 돌리는 정리. 셀러 경계를 넘으므로 정기 실행 주소에서만 부른다. */
export async function dailyMaintenance() {
  const expired = await sql`
    update sellers set plan = 'free', plan_until = null where plan_until < now() returning id`;
  const sessions = await sql`delete from sessions where expires_at < now()`;
  await sql`delete from password_resets where expires_at < now()`;
  // 끝난 주문(테무 송장 등록·직접 처리·취소)의 받는 분 정보는 보관 기간이 지나면 지운다.
  const purged = await sql`
    update orders o set recipient_enc = '', recipient_masked = '보관 기간 지나 지움', recipient_purged_at = now()
    where o.recipient_purged_at is null and o.ordered_at < now() - make_interval(days => ${PII_KEEP_DAYS})
      and (o.status in ('manual', 'canceled')
        or exists (select 1 from purchase_orders po where po.order_id = o.id and (po.status in ('pushed', 'canceled') or (o.platform = 'file' and po.status = 'shipped'))))`;
  const cs = await sql`
    delete from cs_conversations where status = 'closed' and updated_at < now() - make_interval(days => ${CS_KEEP_DAYS})`;
  return { plansExpired: expired.length, sessionsDeleted: sessions.count, recipientsPurged: purged.count, csDeleted: cs.count };
}

/** 정기 실행 주소 확인: Authorization: Bearer $CRON_SECRET */
export function cronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return !!secret && got.length === want.length && crypto.timingSafeEqual(got, want);
}
