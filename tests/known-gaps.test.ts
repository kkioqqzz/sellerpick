import http from "node:http";
import fs from "node:fs";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import CFB from "cfb";
import { describe, expect, it } from "vitest";
import { encodeCp949, pickTracking, readBook } from "@/lib/order-sheet";
import { get, readBody, safeFetch } from "@/lib/safe-fetch";
import { holidaysOf } from "@/lib/schedule";

const weekdays = (y: string) => [...holidaysOf(y)].filter((d) => d.startsWith(y) && new Date(d).getUTCDay() % 6).sort();

describe("옛 엑셀(xls) 읽기", () => {
  it("엑셀 97~2003 파일에서 한글, 날짜, 긴 송장번호를 그대로 읽는다", async () => {
    const file = "old-97.xls", n = 400;
    const { sheets } = await readBook(fs.readFileSync(`tests/fixtures/${file}`), file), rows = sheets[0].rows;
    expect(sheets.map((s) => s.name)).toEqual(["송장 목록"]);
    expect(rows).toHaveLength(n + 1);
    rows.slice(1).forEach((r, i) => expect(r.slice(0, 9)).toEqual([
      `2026123000${String(i).padStart(4, "0")}`, "2026-12-30", i % 3 ? `김철수${i}` : `John ${i}`, "010-1234-5678",
      `서울특별시 강남구 테헤란로 ${i}길 12 셀러픽빌딩 ${i}호`, String(i % 5 + 1), "12900.5", "CJ대한통운", String(601234567000 + i)]));
    const got = pickTracking({ format: "xlsx", sheets });
    expect(got).toHaveLength(n);
    expect(got[3]).toMatchObject({ orderNo: "20261230000003", carrier: "CJ대한통운", tracking: "601234567003" });
  });
  it("엑셀 95 모양(한국어 윈도 코드)도 읽는다", async () => {
    const rec = (type: number, ...parts: (number | Buffer)[]) => {
      const body = Buffer.concat(parts.map((x) => (typeof x === "number" ? Buffer.from([x & 255, x >> 8]) : x))), h = Buffer.alloc(4);
      h.writeUInt16LE(type, 0); h.writeUInt16LE(body.length, 2);
      return Buffer.concat([h, body]);
    };
    const label = (r: number, c: number, t: string) => { const b = encodeCp949(t); return rec(0x204, r, c, 0, b.length, b); };
    const num = Buffer.alloc(8); num.writeDoubleLE(601234567003);
    const name = encodeCp949("송장"), bof = (kind: number) => rec(0x809, 0x500, kind, 0, 0), at = Buffer.alloc(4);
    const head = (o: Buffer) => Buffer.concat([bof(5), rec(0x85, o, 0, Buffer.from([name.length]), name), rec(0x0a)]);
    at.writeUInt32LE(head(at).length);
    const cfb = CFB.utils.cfb_new();
    CFB.utils.cfb_add(cfb, "/Book", Buffer.concat([head(at), bof(0x10), label(0, 0, "받는분"), label(0, 1, "송장번호"), label(1, 0, "홍길동"), rec(0x203, 1, 1, 0, num), rec(0x0a)]));
    const { sheets } = await readBook(Buffer.from(CFB.write(cfb, { type: "buffer" }) as Uint8Array), "a.xls");
    expect(sheets).toEqual([{ name: "송장", rows: [["받는분", "송장번호"], ["홍길동", "601234567003"]] }]);
  });
  it("깨진 파일은 할 일을 알려 준다", async () => {
    await expect(readBook(fs.readFileSync("tests/fixtures/old-97.xls").subarray(0, 3000), "a.xls")).rejects.toThrow(/xlsx/);
  });
});

describe("공휴일 계산", () => {
  it("2027년 월력요항과 같다", () => expect(weekdays("2027")).toEqual([
    "2027-01-01", "2027-02-08", "2027-02-09", "2027-03-01", "2027-05-03", "2027-05-05", "2027-05-13", "2027-07-19", "2027-08-16",
    "2027-09-14", "2027-09-15", "2027-09-16", "2027-10-04", "2027-10-11", "2027-12-27"]));
  it("2028년은 천문연구원 달력과 같다(추석과 겹친 개천절은 하루만 대체)", () => expect(weekdays("2028")).toEqual([
    "2028-01-26", "2028-01-27", "2028-01-28", "2028-03-01", "2028-04-12", "2028-05-01", "2028-05-02", "2028-05-05", "2028-06-06", "2028-07-17",
    "2028-08-15", "2028-10-02", "2028-10-03", "2028-10-04", "2028-10-05", "2028-10-09", "2028-12-25"]));
});

describe("밖의 주소 열기", () => {
  it("내부망으로 이어지는 이름은 연결하는 순간에 막고, 압축된 답은 풀고, 큰 답은 끊는다", async () => {
    let hits = 0;
    const srv = http.createServer((_, res) => { hits++; res.setHeader("content-encoding", "gzip"); res.end(zlib.gzipSync("가".repeat(1000))); });
    await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
    const { port } = srv.address() as AddressInfo;
    for (const h of ["localhost", "127.0.0.1", "[::1]"]) await expect(safeFetch(`http://${h}:${port}/`)).rejects.toThrow();
    expect(hits).toBe(0);
    const open = () => get(new URL(`http://shop.test:${port}/`), AbortSignal.timeout(3000), (_h, o, done) => (o.all ? done(null, [{ address: "127.0.0.1", family: 4 }]) : done(null, "127.0.0.1", 4)));
    expect((await readBody(await open(), 5000)).toString()).toBe("가".repeat(1000));
    await expect(readBody(await open(), 100)).rejects.toThrow("너무 커요");
    srv.close();
  });
});
