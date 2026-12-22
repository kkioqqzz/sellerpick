import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sql } from "./db";
import { decrypt, encrypt, hashPassword, sha256, verifyPassword } from "./crypto";
import { checkLoginLimit, clearLoginFailures, noteLoginFailure } from "./auth";
import { MARKETER } from "./plans";

const COOKIE = "sp_marketer";
const SESSION_DAYS = 30;
const SETUP_DAYS = 7;

export const SOURCES = { tiktok: "틱톡", instagram: "인스타그램", youtube: "유튜브", threads: "쓰레드", kakao: "카카오톡", etc: "기타" } as const;
export type Source = keyof typeof SOURCES;
export const toSource = (s: string | null | undefined): Source => (s && Object.hasOwn(SOURCES, s) ? (s as Source) : "etc");

export type Marketer = { id: string; name: string; code: string; fixed_rate: number | null; discount_pct: number; active: boolean };
export type Bank = { bank: string; account: string; holder: string };

// ── 발급(운영자) ──

const newSetup = () => {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, hash: sha256(token), expires: new Date(Date.now() + SETUP_DAYS * 864e5) };
};

const checkDiscount = (pct: number) => {
  if (!Number.isInteger(pct) || pct < 0 || pct > 50) throw new Error("할인율은 0~50%예요");
};

/** 마케터를 만들고 비밀번호 정하는 링크의 토큰을 돌려준다(원문은 이때 한 번만 보인다). */
export async function issueMarketer(name: string, code: string, fixedRate: number | null, discount: number = MARKETER.discount) {
  name = name.trim().slice(0, 40);
  code = code.trim().toLowerCase();
  if (!name) throw new Error("마케터 이름을 적어 주세요");
  if (!/^[a-z0-9-]{3,20}$/.test(code)) throw new Error("링크 끝 글자는 영어 소문자·숫자·- 로 3~20자예요");
  if (fixedRate != null && (!Number.isInteger(fixedRate) || fixedRate < 1 || fixedRate > 50)) throw new Error("수수료율은 1~50%예요");
  checkDiscount(discount);
  // 가입 칸 하나에 친구 초대 코드와 추천 코드를 같이 받으므로 겹치면 안 된다.
  const [taken] = await sql`select 1 from sellers where invite_code = ${code.toUpperCase()}`;
  const s = newSetup();
  const [m] = taken ? [] : await sql`
    insert into marketers (name, code, fixed_rate, discount_pct, setup_token_hash, setup_expires_at)
    values (${name}, ${code}, ${fixedRate}, ${discount}, ${s.hash}, ${s.expires}) on conflict (code) do nothing returning id`;
  if (!m) throw new Error("이미 쓰는 링크 글자예요. 다른 글자로 해 주세요");
  return { id: m.id as string, setupToken: s.token };
}

export async function reissueSetup(id: string) {
  const s = newSetup();
  const r = await sql`update marketers set setup_token_hash = ${s.hash}, setup_expires_at = ${s.expires} where id = ${id}`;
  if (!r.count) throw new Error("마케터를 찾을 수 없어요");
  return s.token;
}

/** 앞으로 가입하는 셀러부터 새 할인율이 붙는다. */
export async function setMarketerDiscount(id: string, pct: number) {
  checkDiscount(pct);
  await sql`update marketers set discount_pct = ${pct} where id = ${id}`;
}

/** 멈추면 링크 집계와 로그인이 막힌다. 이미 쌓인 수익금은 그대로 정산된다. */
export async function setMarketerActive(id: string, active: boolean) {
  await sql`update marketers set active = ${active} where id = ${id}`;
  if (!active) await sql`delete from marketer_sessions where marketer_id = ${id}`;
}

export const setSignupExcluded = (marketerId: string, sellerId: string, excluded: boolean) =>
  sql`update marketer_signups set excluded = ${excluded} where marketer_id = ${marketerId} and seller_id = ${sellerId}`;

export async function marketerById(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [m] = await sql<(Marketer & { has_password: boolean; bank_enc: string | null })[]>`
    select id, name, code, fixed_rate, discount_pct, active, password_hash is not null as has_password, bank_enc from marketers where id = ${id}`;
  return m ?? null;
}

/** 운영자만 보는 가입 셀러 목록(본인·가족 계정 확인용). */
export const signupsForAdmin = (marketerId: string) => sql<{ seller_id: string; source: Source; excluded: boolean; created_at: Date; name: string | null; email: string | null; paid_krw: number }[]>`
  select g.seller_id, g.source, g.excluded, g.created_at, s.name, s.email,
    (select coalesce(sum(amount_krw), 0) from payments p where p.seller_id = g.seller_id)::int as paid_krw
  from marketer_signups g left join sellers s on s.id = g.seller_id
  where g.marketer_id = ${marketerId} order by g.created_at desc limit 300`;

// ── 로그인 ──

export async function marketerBySetup(token: string): Promise<Marketer | null> {
  const [m] = await sql<Marketer[]>`
    select id, name, code, fixed_rate, discount_pct, active from marketers
    where setup_token_hash = ${sha256(token)} and setup_expires_at > now() and active`;
  return m ?? null;
}

/** 링크로 비밀번호를 정한다. 링크는 한 번 쓰면 끝나고, 다른 기기는 모두 로그아웃된다. */
export async function setMarketerPassword(token: string, password: string): Promise<string> {
  if (password.length < 8) throw new Error("비밀번호는 8자 이상이에요");
  const hash = await hashPassword(password);
  return sql.begin(async (tx) => {
    const [m] = await tx`
      update marketers set password_hash = ${hash}, setup_token_hash = null, setup_expires_at = null
      where setup_token_hash = ${sha256(token)} and setup_expires_at > now() and active returning id`;
    if (!m) throw new Error("링크가 만료됐어요. 운영자에게 새 링크를 받아 주세요");
    await tx`delete from marketer_sessions where marketer_id = ${m.id}`;
    return m.id as string;
  }) as Promise<string>;
}

export async function marketerLogIn(code: string, password: string, ip = "unknown"): Promise<string | null> {
  const key = `marketer:${code.trim().toLowerCase().slice(0, 40)}`;
  await checkLoginLimit(key, ip);
  const [m] = await sql`select id, password_hash from marketers where code = ${code.trim().toLowerCase()} and active`;
  if (!m?.password_hash || !(await verifyPassword(password, m.password_hash))) {
    await noteLoginFailure(key, ip);
    return null;
  }
  await clearLoginFailures(key);
  return m.id;
}

export async function startMarketerSession(id: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await sql`delete from marketer_sessions where expires_at < now()`;
  await sql`insert into marketer_sessions (token_hash, marketer_id, expires_at) values (${sha256(token)}, ${id}, ${expires})`;
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires,
  });
}

export async function endMarketerSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await sql`delete from marketer_sessions where token_hash = ${sha256(token)}`;
  jar.delete(COOKIE);
}

export async function requireMarketer(): Promise<Marketer> {
  const token = (await cookies()).get(COOKIE)?.value;
  const [m] = token
    ? await sql<Marketer[]>`
        select m.id, m.name, m.code, m.fixed_rate, m.discount_pct, m.active from marketer_sessions x join marketers m on m.id = x.marketer_id
        where x.token_hash = ${sha256(token)} and x.expires_at > now() and m.active`
    : [];
  if (!m) redirect("/m/login");
  return m;
}

export async function saveBank(id: string, b: Bank) {
  if (!b.bank || !b.holder || !/^[\d-]{8,25}$/.test(b.account)) throw new Error("은행, 계좌번호, 예금주를 확인해 주세요");
  await sql`update marketers set bank_enc = ${encrypt(JSON.stringify(b))} where id = ${id}`;
}
export const readBank = (enc: string | null): Bank | null => (enc ? JSON.parse(decrypt(enc)) : null);

// ── 링크 클릭 → 가입 ──

export const REF_COOKIE = "sp_ref";
export const refCookie = (code: string, source: Source) => ({
  name: REF_COOKIE, value: `${code}.${source}`, maxAge: MARKETER.cookieDays * 86400, httpOnly: true, sameSite: "lax" as const, path: "/",
  secure: process.env.NODE_ENV === "production",
});

// 카톡·인스타 등이 미리보기를 만들려고 여는 건 사람이 누른 게 아니다.
const BOT = /bot|crawl|spider|scrap|preview|facebookexternalhit|slurp|curl|wget/i;

/**
 * 마케터 링크 클릭. 살아 있는 링크면 true.
 * shortcut: 같은 브라우저가 같은 링크를 이어서 누르면 쿠키로 한 번만 센다. 쿠키를 지우며 누르면 클릭은 부풀릴 수 있음(수익금은 입금 기준이라 영향 없음).
 */
export async function trackClick(code: string, source: Source, prev: string | undefined, userAgent: string): Promise<boolean> {
  const [m] = await sql`select id from marketers where code = ${code.toLowerCase()} and active`;
  if (!m) return false;
  if (prev !== `${code.toLowerCase()}.${source}` && !BOT.test(userAgent)) await sql`insert into marketer_clicks (marketer_id, source) values (${m.id}, ${source})`;
  return true;
}

export type Referral = { marketerId: string; source: Source; code: string; discount: number };

/** 가입할 때 누구 몫인지: 적은 코드가 먼저, 없으면 마지막에 누른 링크(쿠키). */
export async function marketerReferral(code: string, ref: string | undefined): Promise<Referral | null> {
  const [refCode, refSource] = (ref ?? "").split(".");
  const c = (code || refCode).trim().toLowerCase();
  if (!c) return null;
  const [m] = await sql`select id, discount_pct from marketers where code = ${c} and active`;
  return m ? { marketerId: m.id, source: c === refCode ? toSource(refSource) : "etc", code: c, discount: m.discount_pct } : null;
}

export const linkMarketer = (sellerId: string, r: Referral) =>
  sql`insert into marketer_signups (seller_id, marketer_id, source, discount_pct) values (${sellerId}, ${r.marketerId}, ${r.source}, ${r.discount}) on conflict do nothing`;
