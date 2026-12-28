import crypto from "node:crypto";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { createManual } = await import("@/lib/products");
const { createSupplier, linkUrl, getSupplier, setSupplierMail } = await import("@/lib/suppliers");
const { saveAutomation } = await import("@/lib/automation");
const { pickTrackingText } = await import("@/lib/order-sheet");
const O = await import("@/lib/orders");

const sent: any[] = [];
let answer: () => Response;
afterAll(() => sql.end());
beforeEach(() => {
  sent.length = 0;
  answer = () => Response.json({ groupInfo: {}, failedMessageList: [] });
  for (const [k, v] of Object.entries({ SMTP_URL: "", SOLAPI_API_KEY: "K", SOLAPI_API_SECRET: "S", KAKAO_PF_ID: "PF", KAKAO_TEMPLATE_ORDER: "T1", KAKAO_TEMPLATE_REMIND: "T2", SMS_FROM: "02-123-4567" })) vi.stubEnv(k, v);
  vi.stubGlobal("fetch", async (url: string, init: any) => { sent.push({ url, auth: init.headers.authorization, ...JSON.parse(init.body).messages[0] }); return answer(); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const at = (t: string) => new Date(`2026-12-29T${t}:00+09:00`); // 화요일
async function shop(email: string, names: Record<string, string>, times: string[] | null = null) {
  const s = await signUp(email, "pw-12345678", "가게");
  await sql`update sellers set plan = 'pro' where id = ${s}`;
  const sup = await createSupplier(s, { name: "공급", connectType: "link", email: null, memo: "" });
  await setSupplierMail(s, sup, "", times, "010-9999-8888");
  await saveAutomation(s, "pro", { auto_order: true, auto_pay: false, pay_per_order_limit_krw: 0, pay_daily_limit_krw: 0 });
  await sql`update suppliers set trusted = true, last_scheduled_at = null where id = ${sup}`;
  const pid = await createManual(s, { title: "컵", priceKrw: 10000, costKrw: 4000, stock: 1, images: [], sourceText: "", supplierId: sup });
  const add = async (sn: string, name: string) => {
    await withSeller(s, (tx) => O.insertOrder(tx, s, "file", { parentOrderSn: sn, orderSn: sn, goodsId: null, skuId: null, goodsName: "컵", spec: "", quantity: 1, isTest: false, productId: pid,
      ref: { mall: "롯데온" }, recipient: { name, phone: "01012345678", postCode: "06236", address: "서울 강남구 테헤란로 1" } }));
    await O.runAutoOrder(s, "pro");
  };
  for (const [sn, name] of Object.entries(names)) await add(sn, name);
  return { s, sup, add, row: async (sn: string) => (await O.listOrders(s)).find((o) => o.temu_order_sn === sn)! };
}

it("새 발주를 낮에만, 3시간에 한 번 모아서 알림톡으로 알리고 고객 정보는 보내지 않는다", async () => {
  const a = await shop("talk-a@x.test", { "TA-1": "홍길동", "TA-2": "김영희" });
  await O.autoNotices(a.s, "pro", at("07:30"));
  expect(sent).toHaveLength(0);
  await O.autoNotices(a.s, "pro", at("09:00"));
  await O.autoNotices(a.s, "pro", at("09:05"));
  expect(sent).toHaveLength(1);
  const link = linkUrl((await getSupplier(a.s, a.sup))!)!;
  expect(sent[0]).toMatchObject({ url: "https://api.solapi.com/messages/v4/send-many/detail", to: "01099998888", from: "021234567",
    kakaoOptions: { pfId: "PF", templateId: "T1", disableSms: false, variables: { "#{건수}": "2", "#{셀러}": "가게", "#{토큰}": link.split("/s/")[1] } } });
  expect(JSON.stringify(sent[0])).not.toContain("홍길동");
  const [, date, salt, sig] = /date=(\S+), salt=(\w+), signature=(\w+)/.exec(sent[0].auth)!;
  expect(sig).toBe(crypto.createHmac("sha256", "S").update(date + salt).digest("hex"));
  await a.add("TA-3", "이철수");
  await sql`update suppliers set notified_at = ${at("09:00")} where id = ${a.sup}`;
  await O.autoNotices(a.s, "pro", at("11:00"));
  expect(sent).toHaveLength(1);
  await O.autoNotices(a.s, "pro", at("12:30"));
  expect(sent).toHaveLength(2);
  expect(sent[1].kakaoOptions.variables["#{건수}"]).toBe("1");
});

it("접수되지 않으면 발주를 안 보낸 것으로 되돌린다", async () => {
  const a = await shop("talk-b@x.test", { "TB-1": "홍길동" });
  answer = () => Response.json({ failedMessageList: [{ statusCode: "3040", statusMessage: "등록되지 않은 발신번호입니다." }] });
  await expect(O.notifySupplier(a.s, "pro", a.sup)).rejects.toThrow("등록되지 않은 발신번호");
  expect((await O.sheetGroups(a.s))[0]).toMatchObject({ fresh: 1, waiting: 0 });
  await expect(O.notifySupplier(a.s, "pro", a.sup)).rejects.toThrow("10분 뒤");
  await expect(O.notifySupplier(a.s, "free", a.sup)).rejects.toThrow("스탠다드");
});

it("하루가 지나도 송장이 없으면 평일 낮에 하루 한 번만 다시 알린다", async () => {
  const a = await shop("talk-c@x.test", { "TC-1": "홍길동" });
  await sql`update purchase_orders set sheet_sent_at = ${at("09:00")} where supplier_id = ${a.sup}`;
  const next = (t: string) => new Date(+at(t) + 864e5);
  await O.autoNotices(a.s, "pro", at("16:00"));
  await O.autoNotices(a.s, "pro", next("09:00"));
  expect(sent).toHaveLength(0);
  await O.autoNotices(a.s, "pro", next("10:00"));
  await O.autoNotices(a.s, "pro", next("10:05"));
  expect(sent.map((m) => m.kakaoOptions.templateId)).toEqual(["T2"]);
  await O.applyTrackingText(a.s, "CJ 123456789012");
  await O.autoNotices(a.s, "pro", new Date(+next("10:00") + 864e5));
  expect(sent).toHaveLength(1);
});

it("발주 시각을 정한 공급처에는 그 시각에 보낸다", async () => {
  const a = await shop("talk-d@x.test", { "TD-1": "홍길동" }, ["14:00"]);
  await O.autoNotices(a.s, "pro", at("10:00"));
  expect(await O.sendScheduled(a.s, "pro", at("13:00"))).toBe(0);
  expect(await O.sendScheduled(a.s, "pro", at("14:03"))).toBe(1);
  expect(await O.sendScheduled(a.s, "pro", at("14:08"))).toBe(0);
  expect(sent).toHaveLength(1);
});

it("붙여 넣은 카톡 글을 넣되 이미 쓴 송장번호는 다른 주문에 안 붙인다", async () => {
  const a = await shop("talk-e@x.test", { "TE-1": "홍길동", "TE-2": "김영희" });
  expect(await O.applyTrackingText(a.s, "CJ대한통운\n홍길동 1234-5678-9012")).toMatchObject({ done: 1, problems: [] });
  expect(await a.row("TE-1")).toMatchObject({ carrier: "CJ대한통운", tracking_number: "123456789012" });
  expect((await O.applyTrackingText(a.s, "김영희 CJ 123456789012")).problems[0].reason).toContain("이미 다른 주문");
  expect((await O.applyTrackingText(a.s, "김영희 123456789013")).problems[0].reason).toContain("택배사");
  expect(await O.applyTrackingText(a.s, "홍길동 CJ 123456789012")).toMatchObject({ done: 0, same: 1, problems: [] });
  expect((await a.row("TE-2")).po_status).toBe("sent");
});

const W = [{ orderNo: "20261228001", name: "홍길동" }, { orderNo: "20261228002", name: "김민" }, { orderNo: "20261228003", name: "한진수" }, { orderNo: "20261228004", name: "한진수" }];
const pick = (t: string, w = W) => pickTrackingText(t, w).map((l) => (l.bad ? "X" : `${l.orderNo.slice(-1)}:${l.carrier}:${l.tracking}`));
it("글에서 송장을 읽는 규칙: 하나로 딱 맞을 때만", () => {
  expect(pick("홍길동님 010-1234-5678 로젠 123-4567-8901")).toEqual(["1:로젠택배:12345678901"]);
  expect(pick("[홍길동] [오후 3:21] 김민 한진 123456789012")).toEqual(["2:한진택배:123456789012"]); // 보낸 사람 이름은 받는 분이 아니다
  expect(pick("홍길동\n우체국\n6012345678901\n김민\n6012345678902")).toEqual(["1:우체국택배:6012345678901", "2:우체국택배:6012345678902"]);
  expect(pick("20261228003 CJ123456789012")).toEqual(["3:CJ대한통운:123456789012"]);
  expect(pick("한진수 롯데 123456789012")).toEqual(["X"]); // 같은 이름 두 건
  expect(pick("김민수 CJ 123456789012")).toEqual(["X"]); // 다른 사람
  expect(pick("홍길동 CJ 123456789012 123456789013")).toEqual(["X"]);
  expect(pick("CJ 홍길동 123456789012\n김민 123456789012")).toEqual(["X", "X"]);
  expect(pick("홍길동 대신 보냈어요 123456789012")).toEqual(["1:null:123456789012"]);
  expect(pick("홍길동 010-1234-5678\n2026-12-28 출고")).toEqual([]);
  expect(pick("> 홍길동 CJ 123456789012")).toEqual([]);
  expect(pick("CJ 123456789012 보냈습니다", [W[0]])).toEqual(["1:CJ대한통운:123456789012"]);
});
