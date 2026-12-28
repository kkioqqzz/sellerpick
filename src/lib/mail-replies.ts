import { ImapFlow } from "imapflow";
import { simpleParser, type Attachment } from "mailparser";
import { sql } from "./db";
import { sendMail } from "./mailer";
import { applyTrackingFile, applyTrackingText } from "./orders";

// 공급처가 발주서 메일에 답장하면 송장 파일을 읽어 판매처 등록까지 넘긴다. 답장은 늘 셀러에게도 그대로 전달한다.
// 받는 주소는 공급처마다 다르다: 메일함+<공급처 id 32자><전용 링크 해시 앞 12자>@도메인. 전용 링크를 새로 만들면 옛 주소로는 송장을 못 넣는다.

const SHEET = /\.(xlsx|xlsm|xls|csv|tsv|txt)$/i;
const key = (id: string, linkHash: string) => id.replace(/-/g, "") + linkHash.slice(0, 12);

/** 발주서 메일의 답장 주소. 답장 메일함을 설정하지 않았으면 null(셀러가 직접 받는다). */
export function replyAddress(s: { id: string; link_token_hash: string }) {
  const [box, domain] = (process.env.REPLY_MAIL ?? "").split("@");
  return process.env.IMAP_URL && domain ? `${box}+${key(s.id, s.link_token_hash)}@${domain}` : null;
}

/** 답장 한 통을 처리한다. 어느 공급처에게 준 주소도 아니면 false. 셀러에게 전달하지 못하면 던져서 다음 실행 때 다시 한다. */
export async function handleReply(raw: Buffer) {
  const mail = await simpleParser(raw);
  const to = mail.headerLines.filter((h) => ["to", "cc", "delivered-to", "x-original-to"].includes(h.key)).map((h) => h.line).join("\n").replace(/\r?\n\s+/g, "");
  const k = /\+([0-9a-f]{44})@/i.exec(to)?.[1].toLowerCase();
  if (!k) return false;
  const [s] = await sql`
    select s.id, s.name, s.link_token_hash, s.seller_id, x.email from suppliers s join sellers x on x.id = s.seller_id where s.id = ${k.slice(0, 32)}::uuid`;
  if (!s) return false;

  let done = 0, same = 0;
  const notes: string[] = [];
  const add = (name: string, r: Awaited<ReturnType<typeof applyTrackingFile>>) => {
    done += r.done; same += r.same;
    notes.push(...r.problems.map((p) => `${name} ${p.line}번째 줄 (${p.orderNo}): ${p.reason}`));
  };
  const apply = async (buf: Buffer, name: string) => add(name, await applyTrackingFile(s.seller_id, buf, name, s.id));
  if (key(s.id, s.link_token_hash) !== k) notes.push("전용 링크를 새로 만들기 전의 발주서에 온 답장이라 송장을 넣지 않았어요");
  else {
    const files = mail.attachments.filter((a: Attachment) => SHEET.test(a.filename ?? ""));
    for (const a of files) await (a.size > 10e6 ? Promise.reject(new Error("10MB보다 커서 읽지 않았어요")) : apply(a.content, a.filename!)).catch((e) => notes.push(`${a.filename}: ${(e as Error).message}`));
    // 파일 대신 엑셀 표를 본문에 붙여 넣은 답장. 표가 송장표가 아닌 메일이 더 많으니 못 읽어도 따로 알리지 않는다.
    if (!files.length && mail.html && /<table[\s>]/i.test(mail.html)) await apply(Buffer.from(mail.html), "본문 표").catch(() => {});
    if (!files.length && !done && !same && !notes.length && mail.text) await applyTrackingText(s.seller_id, mail.text, s.id).then((r) => add("본문", r)).catch(() => {});
    if (!done && !same && !notes.length) notes.push("답장에서 송장을 찾지 못했어요. 송장이 적혀 있으면 주문 화면에서 직접 넣어 주세요");
  }

  const result = [done && `송장 ${done}건을 넣었어요`, same && `이미 넣은 송장이 ${same}건 있어요`, notes.length && `확인할 것이 ${notes.length}건 있어요`].filter(Boolean).join(". ");
  const sent = await sendMail({
    to: s.email, replyTo: mail.from?.value[0]?.address, subject: `[셀러픽] ${s.name} 답장: ${result}`,
    text: `${result}.\n${notes.map((n) => `· ${n}\n`).join("")}\n${process.env.APP_URL ?? ""}/orders\n\n공급처가 보낸 내용 (이 메일에 답장하면 공급처로 가요)\n제목: ${mail.subject ?? ""}\n\n${mail.text ?? ""}`,
    attachments: mail.attachments.map((a: Attachment) => ({ filename: a.filename ?? "첨부", content: a.content })),
  });
  if (!sent) throw new Error("SMTP_URL 이 없어 답장을 셀러에게 전달하지 못했어요");
  return true;
}

/** 정기 실행: 답장 메일함의 새 메일을 처리한다. 받는 분 정보가 남지 않게 전달한 메일은 지운다. */
export async function pullReplies() {
  if (!process.env.IMAP_URL || !process.env.REPLY_MAIL) return 0;
  const u = new URL(process.env.IMAP_URL);
  const c = new ImapFlow({
    host: u.hostname, port: Number(u.port) || 993, secure: u.protocol === "imaps:", logger: false,
    auth: { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) },
  });
  c.on("error", (e) => console.error("답장 메일함 오류", e.message)); // 안 받으면 연결이 끊길 때 서버가 죽는다
  await c.connect();
  let handled = 0;
  try {
    await c.mailboxOpen("INBOX");
    // 처리하다 실패한 메일은 안 읽음으로 남아 3일 동안 다시 해 본다.
    const uids = (await c.search({ seen: false, since: new Date(Date.now() - 3 * 864e5) }, { uid: true })) || [];
    for (const uid of uids.slice(0, 50)) {
      try {
        const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
        if (!m || !m.source) continue;
        if (await handleReply(m.source)) { await c.messageDelete(String(uid), { uid: true }); handled++; }
        else await c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
      } catch (e) { console.error("답장 처리 실패", uid, (e as Error).message); }
    }
  } finally { await c.logout().catch(() => c.close()); }
  return handled;
}
