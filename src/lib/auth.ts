import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sql, withSeller } from "./db";
import { hashPassword, sha256, verifyPassword } from "./crypto";
import { grant } from "./credits";
import { SIGNUP_BONUS_CREDITS, type PlanId } from "./plans";

const COOKIE = "sp_session";
const SESSION_DAYS = 30;

export type Seller = { id: string; email: string; name: string; plan: PlanId };

export async function signUp(email: string, password: string, name: string): Promise<string> {
  const hash = await hashPassword(password);
  const [s] = await sql`
    insert into sellers (email, password_hash, name) values (${email.toLowerCase()}, ${hash}, ${name})
    on conflict (email) do nothing returning id`;
  if (!s) throw new Error("이미 가입한 이메일이에요");
  await withSeller(s.id, (tx) => grant(tx, s.id, SIGNUP_BONUS_CREDITS, "가입 축하 크레딧"));
  return s.id;
}

// shortcut: 로그인 시도 횟수 제한 없음. 공개 배포 전에 IP·이메일별 제한 추가.
export async function logIn(email: string, password: string): Promise<string | null> {
  const [s] = await sql`select id, password_hash from sellers where email = ${email.toLowerCase()}`;
  if (!s || !(await verifyPassword(password, s.password_hash))) return null;
  return s.id;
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
    select s.id, s.email, s.name, s.plan from sessions x join sellers s on s.id = x.seller_id
    where x.token_hash = ${sha256(token)} and x.expires_at > now()`;
  return s ?? null;
}

export async function requireSeller(): Promise<Seller> {
  const s = await currentSeller();
  if (!s) redirect("/login");
  return s;
}
