import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sql, withSeller } from "./db";
import { hashPassword, sha256, verifyPassword } from "./crypto";
import { grant } from "./credits";
import { SIGNUP_BONUS_CREDITS, type PlanId } from "./plans";
import { inviterByCode, linkInvite } from "./invites";
import { linkMarketer, marketerReferral } from "./marketers";
import { sendVerifyMail } from "./ops";

const COOKIE = "sp_session";
const SESSION_DAYS = 30;

export type Seller = { id: string; email: string; name: string; plan: PlanId; plan_until: Date | null; verified: boolean };

export async function signUp(email: string, password: string, name: string, inviteCode = "", refs?: (string | undefined)[]): Promise<string> {
  // 코드 칸에는 마케터 추천 코드나 친구 초대 코드가 온다. 한 가입은 한쪽에만 잡힌다.
  const marketer = await marketerReferral(inviteCode, refs);
  const inviter = marketer ? null : await inviterByCode(inviteCode);
  const hash = await hashPassword(password);
  const [s] = await sql`
    insert into sellers (email, password_hash, name, terms_agreed_at, email_verified_at)
    values (${email.toLowerCase()}, ${hash}, ${name}, now(), ${process.env.SMTP_URL ? null : new Date()}) -- 메일을 못 보내는 동안은 확인한 것으로 본다
    on conflict (email) do nothing returning id`;
  if (!s) throw new Error("이미 가입한 이메일이에요");
  await sendVerifyMail(s.id).catch((e) => console.error("확인 메일 실패", e)); // 못 받았으면 앱에서 다시 보낸다
  // 탈퇴했다 다시 가입한 이메일은 가입 선물·초대 보상을 다시 받지 않는다.
  const [returning] = await sql`select 1 from deleted_accounts where email_hash = ${sha256(email.toLowerCase())}`;
  if (returning) return s.id;
  await withSeller(s.id, (tx) => grant(tx, s.id, SIGNUP_BONUS_CREDITS, "가입 축하 크레딧"));
  if (inviter) await sql.begin((tx) => linkInvite(tx, s.id, inviter));
  if (marketer) await linkMarketer(s.id, marketer);
  return s.id;
}

// 15분 안에 같은 이메일 5번, 같은 IP 30번 틀리면 잠시 막는다. 마케터 로그인도 같이 쓴다(이메일 자리에 marketer:코드).
export async function checkLoginLimit(email: string, ip: string) {
  const [f] = await sql`
    select count(*) filter (where email = ${email})::int as by_email, count(*) filter (where ip = ${ip})::int as by_ip
    from login_failures where at > now() - interval '15 minutes' and (email = ${email} or ip = ${ip})`;
  if (f.by_email >= 5 || f.by_ip >= 30) throw new Error("로그인 시도가 너무 많아요. 15분 뒤에 다시 해 주세요");
}
export async function noteLoginFailure(email: string, ip: string) {
  await sql`insert into login_failures (email, ip) values (${email}, ${ip})`;
  await sql`delete from login_failures where at < now() - interval '1 day'`;
}
/** 같은 IP에서 하루 10번까지만 가입(무료 크레딧을 여러 번 받아 가는 것 막기). login_failures 표를 같이 쓴다. */
export async function checkSignupLimit(ip: string) {
  if (ip === "unknown") return;
  const key = `signup:${ip}`;
  const [r] = await sql`select count(*)::int as n from login_failures where ip = ${key} and at > now() - interval '1 day'`;
  if (r.n >= 10) throw new Error("오늘은 이 인터넷에서 더 가입할 수 없어요. 내일 다시 해 주세요");
  await noteLoginFailure("signup", key);
}

export const clearLoginFailures = (email: string) => sql`delete from login_failures where email = ${email}`;

export async function logIn(email: string, password: string, ip = "unknown"): Promise<string | null> {
  email = email.toLowerCase();
  await checkLoginLimit(email, ip);
  const [s] = await sql`select id, password_hash from sellers where email = ${email}`;
  if (!s || !(await verifyPassword(password, s.password_hash))) {
    await noteLoginFailure(email, ip);
    return null;
  }
  await clearLoginFailures(email);
  return s.id;
}

export const isAdmin = (email: string) =>
  (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean).includes(email.toLowerCase());

export async function requireAdmin(): Promise<Seller> {
  const s = await requireSeller();
  if (!isAdmin(s.email)) redirect("/");
  return s;
}

export async function startSession(sellerId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await sql`insert into sessions (token_hash, seller_id, expires_at) values (${sha256(token)}, ${sellerId}, ${expires})`;
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires,
  });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await sql`delete from sessions where token_hash = ${sha256(token)}`;
  jar.delete(COOKIE);
}

export async function currentSeller(): Promise<Seller | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [s] = await sql<Seller[]>`
    select s.id, s.email, s.name, s.plan_until, s.email_verified_at is not null as verified,
      case when s.plan_until < now() then 'free' else s.plan end as plan -- 기간이 지나면 정리 작업 전이라도 바로 무료
    from sessions x join sellers s on s.id = x.seller_id
    where x.token_hash = ${sha256(token)} and x.expires_at > now()`;
  return s ?? null;
}

/** 돈이 드는 AI 작업은 이메일을 확인한 셀러만. */
export function assertVerified(s: Seller) {
  if (!s.verified) throw new Error("가입한 이메일을 먼저 확인해 주세요. 메일함(스팸함도)에서 셀러픽 메일의 링크를 눌러 주세요");
}

export async function requireSeller(): Promise<Seller> {
  const s = await currentSeller();
  if (!s) redirect("/login");
  return s;
}
