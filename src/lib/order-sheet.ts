import ExcelJS from "exceljs";
import { CARRIERS } from "./carriers";

/** 발주서 한 칸에 들어갈 값. null 은 공급처 양식에 있지만 우리가 채울 값이 없는 칸(빈칸으로 둔다). */
export const FIELDS = {
  orderNo: "주문번호",
  goods: "상품명",
  option: "옵션",
  qty: "수량",
  name: "받는분",
  phone: "연락처",
  zip: "우편번호",
  addr: "주소",
  cost: "공급가",
  carrier: "택배사",
  tracking: "송장번호",
} as const;
export type Field = keyof typeof FIELDS;
export type Column = { h: string; f: Field | null };

export const DEFAULT_COLUMNS: Column[] = (Object.keys(FIELDS) as Field[]).map((f) => ({ h: FIELDS[f], f }));

// 도매몰·공급처 양식에서 흔히 쓰는 칸 이름. 앞에 있는 낱말일수록 먼저 맞춘다.
const SYNONYMS: [Field, RegExp][] = [
  ["tracking", /송장|운송장|invoice|tracking/i],
  ["carrier", /택배사|배송사|운송사|carrier/i],
  ["zip", /우편|zip|post/i],
  ["phone", /연락처|전화|휴대폰|핸드폰|phone|tel|mobile/i],
  ["addr", /주소|address/i],
  ["name", /받는|수취|수령|수하|고객명|이름|name/i],
  ["qty", /수량|qty|quantity|개수/i],
  ["option", /옵션|규격|사이즈|색상|option|spec/i],
  ["cost", /공급가|도매가|매입가|단가/i],
  ["goods", /상품|품명|품목|제품|goods|product|item/i],
  ["orderNo", /주문번호|주문 번호|order|주문코드/i],
];

const norm = (h: string) => h.replace(/\s+/g, " ").trim();

/** 공급처 양식의 머리줄로 칸을 짐작한다. 못 맞춘 칸은 빈칸(f: null)으로 둔다. */
export function guessColumns(headers: string[]): Column[] {
  const used = new Set<Field>();
  return headers.map(norm).filter(Boolean).map((h) => {
    // "주문번호"는 "주문" 때문에 상품 쪽 낱말보다 먼저 봐야 하고, "받는분 연락처"는 연락처가 먼저다.
    const order = h.includes("주문번호") ? SYNONYMS.filter(([f]) => f === "orderNo")
      : /코드|code/i.test(h) ? [] // 상품코드·택배사코드에 이름을 넣으면 공급처 쪽에서 틀린 값이 된다
      : SYNONYMS;
    const hit = order.find(([f, re]) => !used.has(f) && re.test(h));
    if (hit) used.add(hit[0]);
    return { h, f: hit?.[0] ?? null };
  });
}

export type SheetRow = Record<Exclude<Field, "carrier" | "tracking">, string | number> & { carrier?: string; tracking?: string };

/** 공급처 양식대로 xlsx 발주서를 만든다. 고객 정보는 문자열 칸으로만 넣어 수식으로 읽히지 않게 한다. */
export async function buildSheet(columns: Column[], rows: SheetRow[], title = "발주서") {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.h, width: c.f === "addr" ? 48 : c.f === "goods" ? 30 : c.f === "orderNo" || c.f === "tracking" ? 22 : 14 }));
  for (const r of rows) {
    ws.addRow(columns.map((c) => {
      if (!c.f) return "";
      const v = r[c.f] ?? "";
      return c.f === "qty" || c.f === "cost" ? Number(v) || 0 : String(v);
    }));
  }
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.alignment = { vertical: "middle" };
  head.height = 22;
  columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    // 공급처가 채워서 돌려줄 칸은 노랗게.
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c.f === "carrier" || c.f === "tracking" ? "FFFFF2B3" : "FFF2F4F6" } };
    if (c.f !== "qty" && c.f !== "cost") ws.getColumn(i + 1).numFmt = "@";
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** 엑셀(xlsx)이나 CSV 파일을 줄 배열로 읽는다. 옛 xls 는 읽지 못한다. */
export async function readTable(buf: Buffer, filename: string): Promise<string[][]> {
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  if (isZip) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as any);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    const out: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      for (let i = 1; i <= ws.columnCount; i++) vals.push(cellText(row.getCell(i).value));
      out.push(vals);
    });
    return out;
  }
  if (buf[0] === 0xd0 && buf[1] === 0xcf) throw new Error("옛 엑셀(xls) 파일이에요. 엑셀에서 '다른 이름으로 저장 → xlsx'로 바꿔 올려 주세요");
  if (!/\.(csv|txt)$/i.test(filename) && buf.includes(0)) throw new Error("엑셀(xlsx)이나 CSV 파일만 올릴 수 있어요");
  return parseCsv(decodeText(buf));
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return String(v.result ?? "");
    if (v instanceof Date) return v.toISOString();
  }
  return String(v).trim();
}

// 한국 엑셀이 저장한 CSV 는 대개 CP949 다. UTF-8 로 읽어 깨지면 CP949 로 다시 읽는다.
function decodeText(buf: Buffer) {
  const utf = new TextDecoder("utf-8").decode(buf).replace(/^\uFEFF/, "");
  return utf.includes("\uFFFD") ? new TextDecoder("euc-kr").decode(buf) : utf;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell.trim()); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim()); cell = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

const CARRIER_ALIASES: [RegExp, string][] = [
  [/cj|대한통운/i, "CJ대한통운"],
  [/한진/, "한진택배"],
  [/롯데|현대택배/, "롯데택배"],
  [/우체국|우편|epost/i, "우체국택배"],
  [/로젠/, "로젠택배"],
  [/경동/, "경동택배"],
  [/대신/, "대신택배"],
  [/일양/, "일양로지스"],
  [/합동/, "합동택배"],
  [/cu|편의점/i, "CU편의점택배"],
  [/gs|postbox|포스트박스/i, "GS Postbox"],
];

/** "CJ", "대한통운", "cj대한통운(주)" 같은 표기를 우리 택배사 이름으로 맞춘다. 모르면 null. */
export function normalizeCarrier(name: string): string | null {
  const n = name.replace(/\s/g, "");
  if (!n) return null;
  if (CARRIERS.includes(n)) return n;
  return CARRIER_ALIASES.find(([re]) => re.test(n))?.[1] ?? null;
}

export type TrackingLine = { line: number; orderNo: string; carrier: string | null; carrierRaw: string; tracking: string };

/**
 * 공급처가 돌려준 송장 파일에서 주문번호·택배사·송장번호를 뽑는다.
 * 머리줄은 맨 위 5줄 안에서 주문번호와 송장 칸이 둘 다 있는 줄로 찾는다.
 */
export function pickTracking(table: string[][], defaultCarrier?: string | null): TrackingLine[] {
  const hi = table.slice(0, 5).findIndex((r) => {
    const cols = guessColumns(r);
    return cols.some((c) => c.f === "orderNo") && cols.some((c) => c.f === "tracking");
  });
  if (hi < 0) throw new Error("파일에서 '주문번호'와 '송장번호' 칸을 못 찾았어요. 셀러픽에서 받은 발주서에 송장만 채워 올려 주세요");
  const cols = guessColumns(table[hi]);
  // guessColumns 는 빈 머리칸을 빼므로 원래 칸 위치를 다시 찾는다.
  const idx = (f: Field) => {
    const h = cols.find((c) => c.f === f)?.h;
    return h == null ? -1 : table[hi].findIndex((x) => norm(x) === h);
  };
  const [io, ic, it] = [idx("orderNo"), idx("carrier"), idx("tracking")];
  return table.slice(hi + 1).flatMap((r, i) => {
    const orderNo = (r[io] ?? "").trim(), tracking = (r[it] ?? "").replace(/[\s-]/g, "");
    if (!orderNo || !tracking) return [];
    const carrierRaw = ic >= 0 ? (r[ic] ?? "").trim() : "";
    return [{ line: hi + i + 2, orderNo, tracking, carrierRaw, carrier: carrierRaw ? normalizeCarrier(carrierRaw) : defaultCarrier ?? null }];
  });
}
