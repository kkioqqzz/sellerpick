import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { sign, buildV3Add } from "@/lib/temu";
import { parseProductHtml } from "@/lib/import-product";
import { isPublicAddress } from "@/lib/safe-fetch";
import { decrypt, encrypt, hashPassword, verifyPassword } from "@/lib/crypto";

describe("temu sign", () => {
  it("sorts keys, joins key+value, wraps with secret, md5 uppercase; objects as JSON", () => {
    const params = { type: "a.b", app_key: "k", list: [{ x: 1 }], timestamp: 5 };
    const expected = crypto.createHash("md5").update('S' + 'app_keyk' + 'list[{"x":1}]' + 'timestamp5' + 'typea.b' + 'S').digest("hex").toUpperCase();
    expect(sign(params, "S")).toBe(expected);
  });

  it("builds a v3 add body within Temu limits", () => {
    const body = buildV3Add({
      externalGoodsId: "p1", goodsName: "x".repeat(600), goodsDesc: "d", bulletPoints: ["1", "2", "3", "4", "5", "6"],
      images: [], priceKrw: 12900, stock: 7, shipmentLimitDay: 2,
    }, ["i1", "i2", "i3"]);
    expect(body.goodsBasic.goodsName).toHaveLength(500);
    expect(body.goodsBasic.bulletPoints).toHaveLength(5);
    expect(body.skuList[0].price.basePrice).toEqual({ amount: "12900", currency: "KRW" });
  });
});

describe("parseProductHtml", () => {
  it("reads JSON-LD product first", () => {
    const html = `<script type="application/ld+json">{"@type":"Product","name":"스텐 텀블러","description":"보온 12시간",
      "image":["/a.jpg","https://cdn.x.com/b.jpg"],"offers":{"price":"12,900"}}</script><img src="/logo.png"><img src="/c.jpg">`;
    const d = parseProductHtml(html, "https://shop.example.com/p/1");
    expect(d).toMatchObject({ title: "스텐 텀블러", priceKrw: 12900, text: "보온 12시간" });
    expect(d.images).toEqual(["https://shop.example.com/a.jpg", "https://cdn.x.com/b.jpg", "https://shop.example.com/c.jpg"]);
  });

  it("falls back to og tags and <title>", () => {
    const html = `<title>무선 선풍기 &amp; 거치대</title><meta property="og:image" content="https://i.x/1.jpg">
      <meta name="description" content="3단 풍량">`;
    expect(parseProductHtml(html, "https://x.com")).toMatchObject({ title: "무선 선풍기 & 거치대", priceKrw: null, images: ["https://i.x/1.jpg"], text: "3단 풍량" });
  });
});

describe("isPublicAddress", () => {
  it.each(["127.0.0.1", "10.1.2.3", "192.168.0.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00::1"])("blocks %s", (ip) =>
    expect(isPublicAddress(ip)).toBe(false));
  it.each(["8.8.8.8", "211.234.10.1", "2606:4700::1111"])("allows %s", (ip) => expect(isPublicAddress(ip)).toBe(true));
});

describe("crypto", () => {
  it("round-trips tokens and passwords", async () => {
    expect(decrypt(encrypt("tok-123"))).toBe("tok-123");
    const h = await hashPassword("pw1234!");
    expect(await verifyPassword("pw1234!", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
  });
});

describe("엑셀 발주서 읽기", async () => {
  const fs = await import("node:fs");
  const { guessColumns, normalizeCarrier, pickTracking, readBook, readTable, parseHtmlTables, encodeCp949, buildSheet } = await import("@/lib/order-sheet");
  it("공급처·마켓 양식 칸 이름을 맞춘다", () => {
    expect(guessColumns(["상품주문번호", "수령자명", "받는분 연락처", "우편번호", "주소", "상세주소", "옵션명", "수량", "배송메시지", "택배사코드", "", "판매자 상품코드", "주문자 연락처"]).map((c) => c.f))
      .toEqual(["orderNo", "name", "phone", "zip", "addr", null, "option", "qty", "memo", "carrier", null, "code", "senderPhone"]);
  });
  it("택배사 이름·약칭·코드를 맞춘다", () => {
    expect(["CJ", "대한통운", "CJ 대한통운(주)", "CJGLS", "04", "우체국", "EPOST", "HYUNDAI", "KGB", "몰라택배"].map(normalizeCarrier))
      .toEqual(["CJ대한통운", "CJ대한통운", "CJ대한통운", "CJ대한통운", "CJ대한통운", "우체국택배", "우체국택배", "롯데택배", "로젠택배", null]);
  });
  it("CP949 CSV 를 쓰고 다시 읽는다, 머리줄 위 제목 줄은 건너뛴다", async () => {
    const buf = encodeCp949("12월 발주 회신\r\n주문번호,송장번호\r\nA-1,1234 5678 9012\r\n");
    expect(buf.includes(Buffer.from("c1d6b9aeb9f8c8a3", "hex"))).toBe(true); // "주문번호" CP949
    const t = await readTable(buf, "a.csv");
    expect(pickTracking(t, "한진택배")).toEqual([{ line: 3, orderNo: "A-1", tracking: "123456789012", carrierRaw: "", name: "", phone: "", carrier: "한진택배", bad: undefined }]);
  });
  it("관리자 화면이 내려 주는 xls 이름의 HTML 표와 TSV 도 읽는다", async () => {
    const html = Buffer.from('<html><table><tr><th colspan="2">주문</th><th>송장번호</th></tr><tr><td>주문번호</td><td>택배사</td><td>송장번호</td></tr><tr><td>A&amp;1</td><td>한진</td><td>5555 6666 7777</td></tr></table></html>');
    expect((await readBook(html, "order.xls")).sheets[0].rows[0]).toEqual(["주문", "", "송장번호"]);
    expect(pickTracking(await readBook(html, "order.xls"))[0]).toMatchObject({ orderNo: "A&1", carrier: "한진택배", tracking: "555566667777" });
    const tsv = await readBook(Buffer.from("주문번호\t택배사\t송장번호\nB-2\t롯데\t=\"0123456789\"\n"), "a.txt");
    expect(pickTracking(tsv)[0]).toMatchObject({ orderNo: "B-2", tracking: "0123456789" });
    expect(parseHtmlTables("<p>x</p>")).toEqual([]);
  });
  it("옛 xls 는 xlsx 로 바꿔 달라고 한다", async () => {
    await expect(readBook(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), "a.xls")).rejects.toThrow(/xlsx/);
  });
  it("비밀번호 걸린 xlsx 를 연다", async () => {
    const locked = fs.readFileSync(new URL("./fixtures/sheets/locked-1234.xlsx", import.meta.url));
    await expect(readBook(locked, "a.xlsx")).rejects.toThrow(/비밀번호를 넣고/);
    await expect(readBook(locked, "a.xlsx", "0000")).rejects.toThrow(/맞지 않아요/);
    expect(pickTracking(await readBook(locked, "a.xlsx", "1234"))[0]).toMatchObject({ orderNo: "TEST-1", carrier: "CJ대한통운", tracking: "601234567890" });
  });
  it("xlsx 의 긴 숫자 송장번호를 지수 표기 없이 읽는다", async () => {
    const x = await buildSheet({ columns: [{ h: "주문번호", f: "orderNo" }, { h: "송장번호", f: "qty" }] }, [{ orderNo: "C-3", qty: 601234567890 }]);
    expect((await readTable(x.data, "a.xlsx"))[1]).toEqual(["C-3", "601234567890"]);
  });
});
