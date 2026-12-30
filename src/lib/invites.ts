import crypto from "node:crypto";
import { sql, type Tx } from "./db";
import { grant } from "./credits";
import { INVITE } from "./plans";

// 헷갈리는 글자(0·O·1·I·L)를 뺀 6자리.
const ABC = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const newCode = () => Array.from(crypto.randomBytes(6), (b) => ABC[b % ABC.length]).join("");

export const normalizeCode = (c: string) => c.toUpperCase().replace(/[^0-9A-Z]/g, "");

/** 내 초대 코드. 없으면 만든다(겹치면 다시). */
export async function myInviteCode(sellerId: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const [r] = await sql`
      update sellers set invite_code = coalesce(invite_code, ${newCode()}) where id = ${sellerId}
      returning invite_code`.catch((e) => { if (e.code === "23505") return []; throw e; });
    if (r) return r.invite_code;
  }
  throw new Error("초대 코드를 만들지 못했어요. 잠시 후 다시 해 주세요");
}

/** 가입 전에 코드 주인을 찾는다. 빈 코드면 null, 틀린 코드면 오류. */
export async function inviterByCode(code: string): Promise<string | null> {
  const c = normalizeCode(code);
  if (!c) return null;
  const [r] = await sql`select id from sellers where invite_code = ${c}`;
  if (!r) throw new Error("초대 코드를 찾을 수 없어요. 다시 확인하거나 비워 두세요");
  return r.id;
}

/** 가입 트랜잭션 안에서: 누가 초대했는지 적고, 친구에게 가입 선물을 준다. */
export async function linkInvite(tx: Tx, sellerId: string, inviterId: string) {
  await tx`update sellers set invited_by = ${inviterId} where id = ${sellerId}`;
  await grant(tx, sellerId, INVITE.invitee, "초대 코드 가입 선물");
}

/**
 * 친구가 첫 상세페이지를 만들었거나(activated) 처음 유료 요금제가 됐을 때(paid) 초대한 사람에게 보상.
 * 같은 친구·같은 보상은 한 번만, activated 는 한 달 INVITE.monthlyCap 명까지. 실패해도 본 작업은 막지 않는다.
 */
export async function rewardInviter(inviteeId: string, kind: "activated" | "paid") {
  try {
    await sql.begin(async (tx) => {
      const [s] = await tx`select invited_by from sellers where id = ${inviteeId}`;
      const inviter: string | null = s?.invited_by ?? null;
      if (!inviter) return;
      await tx`select pg_advisory_xact_lock(hashtext(${"invite:" + inviter}))`;
      if (kind === "activated") {
        const [n] = await tx`select count(*)::int as n from invite_rewards
          where inviter_id = ${inviter} and kind = 'activated' and created_at >= date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'`;
        if (n.n >= INVITE.monthlyCap) return;
      }
      const credits = kind === "paid" ? INVITE.paid : INVITE.activated;
      const [r] = await tx`insert into invite_rewards (invitee_id, inviter_id, kind, credits)
        values (${inviteeId}, ${inviter}, ${kind}, ${credits}) on conflict do nothing returning 1`;
      if (r) await grant(tx, inviter, credits, kind === "paid" ? "초대한 친구 유료 시작 보상" : "초대한 친구 첫 상세페이지 보상", inviteeId);
    });
  } catch (e) {
    console.error("초대 보상 실패", e);
  }
}

export async function inviteStats(sellerId: string) {
  const [r] = await sql`select
      (select count(*) from sellers where invited_by = ${sellerId})::int as joined,
      (select count(*) from invite_rewards where inviter_id = ${sellerId} and kind = 'activated')::int as activated,
      (select count(*) from invite_rewards where inviter_id = ${sellerId} and kind = 'paid')::int as paid,
      (select coalesce(sum(credits), 0) from invite_rewards where inviter_id = ${sellerId})::int as earned,
      (select count(*) from invite_rewards where inviter_id = ${sellerId} and kind = 'activated' and created_at >= date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')::int as this_month`;
  return r as { joined: number; activated: number; paid: number; earned: number; this_month: number };
}
