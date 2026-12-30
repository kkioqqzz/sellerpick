import nodemailer from "nodemailer";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

const mails: any[] = [];
let mailFails = false, tooBig = false;
let inbox: { uid: number; source: Buffer; seen?: boolean }[] = [];
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("@/lib/mailer", () => ({ sendMail: async (m: any) => { if (mailFails || (tooBig && m.attachments?.length)) throw new Error("smtp"); mails.push(m); return true; } }));
vi.mock("imapflow", () => ({ ImapFlow: class {
  on() {} async connect() {} async mailboxOpen() {} async logout() {}
  async search() { return inbox.filter((m) => !m.seen).map((m) => m.uid); }
  async fetchOne(uid: string) { return inbox.find((m) => m.uid === Number(uid)); }
  async messageDelete(uid: string) { inbox = inbox.filter((m) => m.uid !== Number(uid)); }
  async messageFlagsAdd(uid: string) { inbox.find((m) => m.uid === Number(uid))!.seen = true; }
} }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { createManual } = await import("@/lib/products");
const { createSupplier, rotateLink } = await import("@/lib/suppliers");
const O = await import("@/lib/orders");
const { pullReplies, replyTrouble } = await import("@/lib/mail-replies");

afterAll(() => sql.end());
beforeEach(() => {
  vi.stubEnv("SMTP_URL", "smtp://x"); vi.stubEnv("REPLY_MAIL", "songjang@om.test"); vi.stubEnv("IMAP_URL", "imaps://u:p@imap.test");
  mails.length = 0; mailFails = false; tooBig = false; inbox = [];
});
afterEach(() => vi.unstubAllEnvs());

async function shop(email: string, sns: string[]) {
  const s = await signUp(email, "pw-12345678", "가게");
  await sql`update sellers set plan = 'standard' where id = ${s}`;
  const sup = await createSupplier(s, { name: "공급", connectType: "email", email: "sup@x.test", memo: "" });
  const pid = await createManual(s, { title: "컵", priceKrw: 10000, costKrw: 4000, stock: 1, images: [], sourceText: "", supplierId: sup });
  for (const sn of sns) await withSeller(s, (tx) => O.insertOrder(tx, s, "file", { parentOrderSn: sn, orderSn: sn, goodsId: null, skuId: null, goodsName: "컵", spec: "", quantity: 1, isTest: false, productId: pid,
    ref: { mall: "롯데온" }, recipient: { name: "홍길동", phone: "01012345678", postCode: "06236", address: "서울 강남구 테헤란로 1" } }));
  await O.runAutoOrder(s, "standard");
  mails.length = 0;
  await O.mailSheet(s, sup);
  const to = mails.pop().replyTo as string;
  return { sup, to, row: async (sn: string) => (await O.listOrders(s)).find((o) => o.temu_order_sn === sn)! };
}
let uid = 0;
/** 실제 메일 원문을 만들어 메일함에 넣는다. */
async function arrive(to: string, m: object) {
  const r = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({ from: "sup@x.test", to, subject: "RE: 발주서", text: "송장 보냅니다", ...m });
  inbox.push({ uid: ++uid, source: r.message as Buffer });
}
const csv = (...rows: string[]) => ({ attachments: [{ filename: "송장 회신.csv", content: `주문번호,택배사,송장번호\n${rows.join("\n")}` }] });

it("답장에 붙은 송장 파일을 그 공급처 발주에 넣고, 셀러에게 전달한 뒤 지운다", async () => {
  const a = await shop("reply-a@x.test", ["RA-1", "RA-2"]), b = await shop("reply-b@x.test", ["RB-1"]);
  expect(a.to).toMatch(/^songjang\+[0-9a-f]{44}@om\.test$/);
  expect(a.to).not.toBe(b.to);
  await arrive(a.to, csv("RA-1,CJ,123456789012", "RA-2,없는택배,123456789013", "RB-1,CJ,123456789014"));
  expect(await pullReplies()).toBe(1);
  expect(await a.row("RA-1")).toMatchObject({ po_status: "shipped", carrier: "CJ대한통운", tracking_number: "123456789012" });
  expect((await a.row("RA-2")).po_status).toBe("sent");
  expect((await b.row("RB-1")).po_status).toBe("sent"); // 다른 셀러의 주문은 못 건드린다
  expect(mails).toHaveLength(1);
  expect(mails[0]).toMatchObject({ to: "reply-a@x.test", replyTo: "sup@x.test" });
  expect(mails[0].subject).toContain("송장 1건을 넣었어요. 확인할 것이 2건");
  expect(mails[0].text).toContain("송장 보냅니다");
  expect(mails[0].attachments).toHaveLength(1);
  expect(inbox).toHaveLength(0);
});

it("본문에 붙인 표도 읽고, 표가 없는 답장은 셀러에게 넘긴다", async () => {
  const a = await shop("reply-c@x.test", ["RC-1"]);
  await arrive(a.to, { html: "<table><tr><td>주문번호</td><td>택배사</td><td>송장번호</td></tr><tr><td>RC-1</td><td>한진</td><td>123456789012</td></tr></table>" });
  await arrive(a.to, { text: "그 상품은 품절이에요" });
  await pullReplies();
  expect((await a.row("RC-1")).tracking_number).toBe("123456789012");
  expect(mails[1].text).toContain("송장을 찾지 못했어요");
  expect(mails[1].text).toContain("품절이에요");
});

it("셀러에게 전달하지 못하면 메일을 남겨 다음에 다시 하고, 송장은 두 번 넣지 않는다", async () => {
  const a = await shop("reply-d@x.test", ["RD-1"]);
  await arrive(a.to, csv("RD-1,CJ,123456789012"));
  mailFails = true;
  expect(await pullReplies()).toBe(0);
  expect(inbox).toHaveLength(1);
  expect(inbox[0].seen).toBeFalsy();
  mailFails = false;
  expect(await pullReplies()).toBe(1);
  expect(mails[0].subject).toContain("이미 넣은 송장이 1건");
});

it("링크를 새로 만든 뒤 옛 주소로 온 답장은 넣지 않고 알리고, 모르는 메일은 읽음으로만 둔다", async () => {
  const a = await shop("reply-e@x.test", ["RE-1"]);
  const [{ seller_id }] = await sql`select seller_id from suppliers where id = ${a.sup}`;
  await rotateLink(seller_id, a.sup);
  await arrive(a.to, csv("RE-1,CJ,123456789012"));
  await arrive("songjang@om.test", csv("RE-1,CJ,123456789012"));
  expect(await pullReplies()).toBe(1);
  expect((await a.row("RE-1")).po_status).toBe("sent");
  expect(mails).toHaveLength(1);
  expect(mails[0].text).toContain("전용 링크를 새로 만들기 전");
  expect(inbox).toMatchObject([{ seen: true }]);
});

it("빈 발주서를 돌려보내고 본문에 적은 송장도 읽고, 인용된 지난 메일은 읽지 않는다", async () => {
  const a = await shop("reply-g@x.test", ["RG-1"]);
  await arrive(a.to, { ...csv("RG-1,,"), text: "내일 보낼게요\n\n-----Original Message-----\nRG-1 CJ 123456789011" });
  await pullReplies();
  expect((await a.row("RG-1")).tracking_number).toBeNull();
  await arrive(a.to, { ...csv("RG-1,,"), text: "홍길동 CJ 123456789012" });
  await pullReplies();
  expect((await a.row("RG-1")).tracking_number).toBe("123456789012");
});

it("첨부가 커서 전달이 안 되면 내용만 전달하고, 아예 막히면 운영자에게 한 번 알린다", async () => {
  vi.stubEnv("ADMIN_EMAILS", "op@x.test");
  const a = await shop("reply-h@x.test", ["RH-1"]);
  tooBig = true;
  await arrive(a.to, csv("RH-1,CJ,123456789012"));
  expect(await pullReplies()).toBe(1);
  expect(mails[0].text).toContain("송장 회신.csv)은 전달하지 못했어요");
  await replyTrouble("막힘"); await replyTrouble("막힘");
  expect(mails.filter((m) => m.to === "op@x.test")).toHaveLength(1);
});

it("답장 메일함을 설정하지 않으면 답장은 지금처럼 셀러가 받는다", async () => {
  vi.stubEnv("IMAP_URL", "");
  expect((await shop("reply-f@x.test", ["RF-1"])).to).toBe("reply-f@x.test");
  expect(await pullReplies()).toBe(0);
});
