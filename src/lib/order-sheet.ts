import ExcelJS from "exceljs";
import { CARRIERS } from "./carriers";
import { decryptOffice, encryptedParts } from "./office-crypto";
import { readXls } from "./xls";

/** 발주서 한 칸에 들어갈 값. f: null 은 공급처 양식에 있지만 우리가 채울 값이 없는 칸(빈칸으로 둔다). */
export const FIELDS = {
  orderNo: "주문번호",
  orderDate: "주문일",
  code: "공급처 상품코드",
  goods: "상품명",
  option: "옵션",
  qty: "수량",
  cost: "공급가",
  name: "받는분",
  phone: "연락처",
  zip: "우편번호",
  addr: "주소",
  memo: "배송메시지",
  sender: "보내는분",
  senderPhone: "보내는분 연락처",
  carrier: "택배사",
  tracking: "송장번호",
} as const;
export type Field = keyof typeof FIELDS;
export type Column = { h: string; f: Field | null };
export type SheetFormat = "xlsx" | "csv" | "csv-cp949";
export const FORMATS: Record<SheetFormat, string> = { xlsx: "엑셀 (xlsx)", csv: "CSV (UTF-8)", "csv-cp949": "CSV (한글 엑셀용 CP949)" };

/** 공급처 양식: 칸, 머리줄 위의 안내 줄, 파일 형식, 시트 이름, 보내는 분. */
export type Template = { columns: Column[]; pre?: string[][]; format?: SheetFormat; sheet?: string; sender?: string; senderPhone?: string };

const DEFAULT_FIELDS: Field[] = ["orderNo", "goods", "option", "qty", "name", "phone", "zip", "addr", "memo", "cost", "carrier", "tracking"];
export const DEFAULT_TEMPLATE: Template = { columns: DEFAULT_FIELDS.map((f) => ({ h: FIELDS[f], f })), format: "xlsx" };

// 마켓·도매몰·공급처 양식에서 실제로 쓰는 칸 이름. 위에서부터 먼저 맞춘다(겹치는 낱말이 있어 순서가 중요).
const SYNONYMS: [Field, RegExp][] = [
  ["tracking", /송장|운송장|invoice|tracking|운송번호|등기번호/i],
  ["carrier", /택배사|배송사|운송사|택배업체|배송업체|택배회사|carrier|courier|delivery ?company/i],
  ["orderNo", /주문번호|주문 번호|order ?(no|num|id)|주문코드|발주번호|관리번호|주문id/i],
  ["senderPhone", /(보내는|발송인|송하인|주문자|구매자|발신|판매자).*(연락|전화|휴대|핸드폰|번호)/],
  ["sender", /보내는|발송인|송하인|주문자|구매자|발신|판매자명/],
  ["zip", /우편|zip|post ?code/i],
  ["phone", /연락처|전화|휴대|핸드폰|phone|tel|mobile|^hp/i],
  ["addr", /주소|통합\s*배송지|배송지$|address/i],
  ["name", /받는|수취|수령|수하|고객명|성함|이름|^name|recipient/i],
  ["memo", /배송\s*메(시|세)지|요청\s*사항|배송\s*요청|배송\s*메모|메모|비고|message/i],
  ["code", /(상품|품목|제품|자체|판매자|업체|공급사?)\s*(코드|번호)|품번|sku|바코드|모델/i],
  ["qty", /수량|qty|quantity|개수|주문량/i],
  ["option", /옵션|규격|사이즈|색상|option|spec|단품/i],
  ["cost", /공급가|도매가|매입가|단가|원가|price/i],
  ["orderDate", /주문일|발주일|결제일|일자|날짜|date/i],
  ["goods", /상품|품명|품목|제품|goods|product|item/i],
];

const norm = (h: unknown) => String(h ?? "").replace(/\s+/g, " ").trim();

/** 머리줄 한 줄로 칸을 짐작한다. 빈 머리칸도 자리를 지키도록 그대로 둔다(f: null). */
export function guessColumns(headers: unknown[]): Column[] {
  const used = new Set<Field>();
  const cols = headers.map(norm).map((h) => {
    // 옵션코드에 옵션 글을 넣으면 공급처 쪽에서 틀린 값이 된다.
    const hit = h && !/옵션\s*(코드|번호|id)/i.test(h) ? SYNONYMS.find(([f, re]) => !used.has(f) && re.test(h)) : undefined;
    if (hit) used.add(hit[0]);
    return { h, f: hit?.[0] ?? null };
  });
  while (cols.length && !cols[cols.length - 1].h) cols.pop();
  return cols;
}

/** 맨 위 10줄에서 머리줄을 찾는다: 아는 칸이 가장 많은 줄(최소 need 개). */
export function findHeader(table: string[][], need = 3) {
  let best = -1, score = need - 1;
  table.slice(0, 10).forEach((r, i) => {
    const n = guessColumns(r).filter((c) => c.f).length;
    if (n > score) { best = i; score = n; }
  });
  return best;
}

export type SheetRow = Partial<Record<Field, string | number>>;

const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const cellValue = (c: Column, r: SheetRow) => {
  if (!c.f) return "";
  const v = r[c.f] ?? "";
  return c.f === "qty" || c.f === "cost" ? (v === "" ? "" : Number(v) || 0) : String(v);
};

/** 공급처 양식대로 발주서 파일을 만든다. 고객 정보는 문자열 칸으로만 넣어 수식으로 읽히지 않게 한다. */
export async function buildSheet(t: Template, rows: SheetRow[], title = "발주서", raw: (string | number | null)[][] = []): Promise<{ data: Buffer; ext: string; type: string }> {
  const fmt = t.format ?? "xlsx";
  const lines = [...(t.pre ?? []), t.columns.map((c) => c.h), ...rows.map((r) => t.columns.map((c) => cellValue(c, r))), ...raw];
  if (fmt === "csv" || fmt === "csv-cp949") {
    const text = lines.map((l) => l.map(csvCell).join(",")).join("\r\n") + "\r\n";
    return { data: fmt === "csv" ? Buffer.from("\uFEFF" + text) : encodeCp949(text), ext: "csv", type: "text/csv" };
  }
  const wb = new ExcelJS.Workbook();
  const pre = t.pre?.length ?? 0;
  const ws = wb.addWorksheet((t.sheet ?? title).replace(/[\\/?*[\]:]/g, " ").slice(0, 31), { views: [{ state: "frozen", ySplit: pre + 1 }] });
  for (const l of lines) ws.addRow(l);
  t.columns.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.f === "addr" ? 48 : c.f === "goods" ? 30 : c.f === "orderNo" || c.f === "tracking" ? 22 : 14;
    if (c.f !== "qty" && c.f !== "cost") ws.getColumn(i + 1).numFmt = "@";
    const cell = ws.getRow(pre + 1).getCell(i + 1);
    cell.font = { bold: true };
    // 공급처가 채워서 돌려줄 칸은 노랗게.
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: c.f === "carrier" || c.f === "tracking" ? "FFFFF2B3" : "FFF2F4F6" } };
  });
  return { data: Buffer.from(await wb.xlsx.writeBuffer()), ext: "xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
}

/** 표를 탭으로 나눈 글로. 엑셀·구글 시트에 붙여 넣으면 칸이 그대로 나뉜다. */
export const toTsv = (t: Template, rows: SheetRow[]) =>
  [t.columns.map((c) => c.h), ...rows.map((r) => t.columns.map((c) => cellValue(c, r)))]
    .map((l) => l.map((v) => String(v).replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");

// ── 읽기 ──

export type Book = { format: SheetFormat; sheets: { name: string; rows: string[][] }[] };

const isZip = (b: Buffer) => b[0] === 0x50 && b[1] === 0x4b;
const isCfb = (b: Buffer) => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;

/**
 * 셀러·공급처가 실제로 주고받는 표 파일을 모두 읽는다:
 * xlsx·xlsm, 비밀번호 걸린 xlsx, 옛 xls, xls 이름의 HTML 표(관리자 화면 내려받기), CSV·TSV(UTF-8·CP949).
 */
export async function readBook(buf: Buffer, filename: string, password = ""): Promise<Book> {
  if (encryptedParts(buf)) buf = decryptOffice(buf, password);
  if (isZip(buf)) {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf as any); } catch { throw new Error("엑셀 파일을 열지 못했어요. 엑셀에서 열어 'xlsx'로 다시 저장해 올려 주세요"); }
    return {
      format: "xlsx",
      sheets: wb.worksheets.map((ws) => {
        const rows: string[][] = [];
        ws.eachRow({ includeEmpty: true }, (row, n) => {
          const vals: string[] = [];
          for (let i = 1; i <= ws.columnCount; i++) vals.push(cellText(row.getCell(i).value));
          rows[n - 1] = vals;
        });
        return { name: ws.name, rows: Array.from(rows, (r) => r ?? []) };
      }),
    };
  }
  if (isCfb(buf)) {
    try { return { format: "xlsx", sheets: readXls(buf).map((s) => ({ name: s.name, rows: s.rows.map((r) => r.map(cellText)) })) }; }
    catch (e) {
      throw new Error((e as Error).message === "password" ? "비밀번호가 걸린 옛 엑셀(xls) 파일이에요. 엑셀에서 비밀번호를 풀고 'xlsx'로 저장해 올려 주세요"
        : "옛 엑셀(xls) 파일을 열지 못했어요. 엑셀에서 열어 'xlsx'로 다시 저장해 올려 주세요");
    }
  }
  if (buf.includes(0)) throw new Error("엑셀(xlsx·xls)이나 CSV 파일만 올릴 수 있어요");
  const { text, cp949 } = decodeText(buf);
  // HTML 표로 된 'xls'는 받는 쪽도 대개 xlsx 를 받으니 내보낼 때는 xlsx 로 만든다.
  if (/<table[\s>]/i.test(text)) return { format: "xlsx", sheets: parseHtmlTables(text) };
  const first = text.split(/\r?\n/, 1)[0];
  const delim = (first.match(/\t/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? "\t" : ",";
  return { format: cp949 ? "csv-cp949" : "csv", sheets: [{ name: filename.replace(/\.\w+$/, ""), rows: parseCsv(text, delim) }] };
}

/** 첫 시트(또는 머리줄이 있는 첫 시트)의 줄들. */
export async function readTable(buf: Buffer, filename: string, password = "") {
  const book = await readBook(buf, filename, password);
  return (book.sheets.find((s) => findHeader(s.rows, 2) >= 0) ?? book.sheets[0])?.rows ?? [];
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (typeof v === "number") return numText(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("").trim();
    if ("text" in v) return String(v.text).trim();
    if ("result" in v) return typeof v.result === "number" ? numText(v.result) : String(v.result ?? "").trim();
    if ("error" in v) return "";
  }
  return String(v).trim();
}

// 601234567890 같은 긴 송장번호가 6.01E+11 로 바뀌지 않게 정수는 그대로 쓴다.
const numText = (n: number) => (Number.isInteger(n) ? BigInt(n).toString() : String(n));

/** 한국 엑셀이 저장한 CSV 는 대개 CP949 다. UTF-8 로 읽어 깨지면 CP949 로 다시 읽는다. */
function decodeText(buf: Buffer) {
  const utf = new TextDecoder("utf-8").decode(buf).replace(/^\uFEFF/, "");
  return utf.includes("\uFFFD") ? { text: new TextDecoder("euc-kr").decode(buf), cp949: true } : { text: utf, cp949: false };
}

export function parseCsv(text: string, delim = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const end = () => { row.push(cell.trim()); cell = ""; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && !cell) q = true;
    else if (c === delim) end();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      end(); rows.push(row); row = [];
    } else cell += c;
  }
  if (cell || row.length) { end(); rows.push(row); }
  // ="0101234" 처럼 엑셀이 앞자리 0 을 지키려고 감싼 값을 푼다.
  return rows.map((r) => r.map((v) => v.replace(/^="(.*)"$/, "$1")));
}

const unescapeHtml = (s: string) => s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** 관리자 화면들이 'xls'라고 내려 주는 HTML 표. colspan 은 빈칸으로 채운다. */
export function parseHtmlTables(html: string) {
  return [...html.matchAll(/<table[\s\S]*?<\/table>/gi)].map((t, i) => ({
    name: `표${i + 1}`,
    rows: [...t[0].matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((tr) =>
      [...tr[0].matchAll(/<t([dh])([^>]*)>([\s\S]*?)<\/t\1>/gi)].flatMap((m) => {
        const span = +(m[2].match(/colspan\s*=\s*"?(\d+)/i)?.[1] ?? 1);
        return [unescapeHtml(m[3]), ...Array(Math.max(0, span - 1)).fill("")];
      })),
  }));
}

// ── CP949 쓰기: TextDecoder("euc-kr") 표를 거꾸로 만들어 쓴다(새 의존성 없이). ──
let cp949Map: Map<string, number> | null = null;
export function encodeCp949(text: string) {
  if (!cp949Map) {
    cp949Map = new Map();
    const dec = new TextDecoder("euc-kr");
    for (let a = 0x81; a <= 0xfe; a++) for (let b = 0x41; b <= 0xfe; b++) {
      const ch = dec.decode(Uint8Array.of(a, b));
      if (ch.length === 1 && ch !== "\uFFFD" && !cp949Map.has(ch)) cp949Map.set(ch, (a << 8) | b);
    }
  }
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) { out.push(cp); continue; }
    const code = cp949Map.get(ch);
    if (code == null) out.push(0x3f); // CP949 에 없는 글자(이모지 등)는 ? 로
    else out.push(code >> 8, code & 0xff);
  }
  return Buffer.from(out);
}

// ── 택배사 ──
const CARRIER_ALIASES: [RegExp, string][] = [
  [/cj|대한통운|cjgls|^04$/i, "CJ대한통운"],
  [/한진|hanjin|^05$/i, "한진택배"],
  [/롯데|현대택배|lotte|hyundai|^08$/i, "롯데택배"],
  [/우체국|우편|epost|^post$|^01$/i, "우체국택배"],
  [/로젠|logen|kgb|^06$/i, "로젠택배"],
  [/경동|kdexp|^23$/i, "경동택배"],
  [/대신|daesin|^22$/i, "대신택배"],
  [/일양|ilyang|^11$/i, "일양로지스"],
  [/합동|hdexp|^32$/i, "합동택배"],
  [/cu|편의점|cupost|^46$/i, "CU편의점택배"],
  [/gs|postbox|포스트박스|cvsnet|^24$/i, "GS Postbox"],
];

/** "CJ", "대한통운", "CJGLS", 택배사 코드 "04" 같은 표기를 우리 택배사 이름으로 맞춘다. 모르면 null. */
export function normalizeCarrier(name: string): string | null {
  const n = name.replace(/\s|\(주\)|주식회사/g, "");
  if (!n) return null;
  if (CARRIERS.includes(n)) return n;
  return CARRIER_ALIASES.find(([re]) => re.test(n))?.[1] ?? null;
}

/** 전화번호를 숫자만 남기고, 엑셀이 지운 앞자리 0 을 붙인다(1012345678 → 01012345678). */
export const normPhone = (p: string) => {
  const d = p.replace(/\D/g, "").replace(/^820?(?=[1-9]\d{7,10}$)/, "0"); // +82 10-… → 010…
  return /^1\d{8,9}$/.test(d) ? `0${d}` : d;
};

export type TrackingLine = {
  line: number; orderNo: string; name: string; phone: string; carrier: string | null; carrierRaw: string; tracking: string; bad?: string;
};

/**
 * 공급처가 돌려준 송장 파일에서 주문번호(없으면 받는분·연락처)와 택배사·송장번호를 뽑는다.
 * 모든 시트를 보고, 머리줄은 맨 위 10줄 안에서 찾는다.
 */
export function pickTracking(book: Book | string[][], defaultCarrier?: string | null): TrackingLine[] {
  const sheets = Array.isArray(book) ? [{ rows: book }] : book.sheets;
  for (const { rows } of sheets) {
    const hi = rows.slice(0, 10).findIndex((r) => {
      const fs = new Set(guessColumns(r).map((c) => c.f));
      return fs.has("tracking") && (fs.has("orderNo") || (fs.has("name") && fs.has("phone")));
    });
    if (hi < 0) continue;
    const cols = guessColumns(rows[hi]);
    const at = (f: Field) => cols.findIndex((c) => c.f === f);
    const [io, iname, iphone, ic, it] = [at("orderNo"), at("name"), at("phone"), at("carrier"), at("tracking")];
    return rows.slice(hi + 1).flatMap((r, i) => {
      const raw = (r[it] ?? "").trim(), tracking = raw.replace(/[\s-]/g, "");
      const orderNo = io >= 0 ? (r[io] ?? "").trim() : "";
      if (!tracking) return [];
      const carrierRaw = ic >= 0 ? (r[ic] ?? "").trim() : "";
      return [{
        line: hi + i + 2, orderNo, tracking, carrierRaw,
        name: iname >= 0 ? (r[iname] ?? "").trim() : "", phone: iphone >= 0 ? normPhone(r[iphone] ?? "") : "",
        carrier: carrierRaw ? normalizeCarrier(carrierRaw) : defaultCarrier ?? null,
        // CSV 를 엑셀로 열었다 저장하면 긴 숫자가 6.01235E+11 로 망가진다. 되살릴 수 없으니 알려 준다.
        bad: /^\d(\.\d+)?e\+?\d+$/i.test(raw) ? "송장번호가 6.01E+11처럼 잘렸어요(엑셀 숫자 표기). 칸을 텍스트로 바꿔 다시 넣어 주세요" : undefined,
      }];
    });
  }
  throw new Error("파일에서 '송장번호'와 '주문번호'(또는 받는분·연락처) 칸을 못 찾았어요. 셀러픽에서 받은 발주서에 송장만 채워 올려 주세요");
}

// 글에서는 택배사 이름만 따로 떨어져 있을 때만 믿는다. '대신 보냈어요', 이름 '한진수'를 택배사로 읽지 않게.
const CARRIER_WORD = /^(cj|cj택배|cj대한통운|대한통운|한진|한진택배|롯데|롯데택배|우체국|우체국택배|우편|등기|로젠|로젠택배|경동|경동택배|대신택배|대신화물|일양|일양로지스|합동|합동택배|cu|cu택배|cu편의점택배|gs|gs택배|gs포스트박스)$/i;
const PHONE = /(?<!\d)(?:01[016789]|050\d|02|0[3-6]\d)[-\s.]?\d{3,4}[-\s.]?\d{4}(?!\d)/g;

const UNKNOWN_CARRIER = /^[가-힣A-Za-z]+(택배|통운|로지스|로지스틱스|익스프레스|화물|퀵)$/;
// 송장번호와 자릿수가 비슷한 번호. 메일 서명과 정산 이야기에 자주 있다.
const NOT_TRACKING = /은행|계좌|예금|입금|사업자|등록번호|카드/;
const FILLER = /운송장|송장|번호|택배|발송|출고|완료|보냈습니다|보냈어요|보냅니다|보내드립니다|했습니다|했어요|입니다|이에요|예요|이요|[^가-힣A-Za-z]/g;

type Waiting = { orderNo: string; name: string };

/**
 * 카톡·문자·메일에 글로 적은 송장을 읽는다("홍길동 CJ 1234-5678-9012", 이름과 번호가 다른 줄이어도 된다).
 * 송장을 잘못 올리면 판매처 제재로 이어지니, 이름(또는 주문번호)·택배사·번호가 하나로 딱 맞을 때만 돌려주고 나머지는 이유를 단다.
 */
export function pickTrackingText(text: string, waiting: Waiting[]): TrackingLine[] {
  const out: TrackingLine[] = [];
  // header: 목록 맨 위에 따로 적은 택배사(아래 줄에 모두 쓴다). once: 한 사람에게만 적은 택배사.
  let header: string | null = null, once: string | null | undefined, near: Waiting[] = [], numberFirst = false;
  text.split(/\r?\n/).slice(0, 5000).forEach((raw, i) => {
    if (/^\s*>/.test(raw)) return; // 메일에서 인용한 지난 글
    // 카톡에서 여러 줄을 복사하면 앞에 '[보낸 사람] [오후 3:21]'이 붙는다. 보낸 사람을 받는 분으로 읽지 않는다.
    let s = raw.replace(/^\s*\[[^\]]*\]\s*\[(오전|오후)[^\]]*\]\s*/, "").replace(/^\s*\d{4}[년.][^,]{4,24}\d:\d\d, [^:]{1,30} : /, "").trim();
    if (!s) return;
    let here = waiting.filter((w) => w.orderNo && s.includes(w.orderNo));
    for (const w of here) s = s.replaceAll(w.orderNo, " ");
    for (const w of here.length ? here : waiting) {
      const re = new RegExp(`(?<![가-힣A-Za-z])${w.name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=님|씨|고객|[^가-힣A-Za-z]|$)`, "g");
      if (w.name.trim().length < 2 || !re.test(s)) continue;
      if (!here.includes(w)) here = [...here, w];
    }
    for (const w of here) s = s.replaceAll(w.name.trim(), " ");
    if (NOT_TRACKING.test(s)) return;
    s = s.replace(PHONE, " ").replace(/(?<!\d)\d{3}-\d{2}-\d{5}(?!\d)/g, " ");
    const nums = [...new Set((s.match(/(?<!\d)\d(?:[-\s]?\d){9,13}(?!\d)/g) ?? []).map((n) => n.replace(/\D/g, "")))];
    const words = s.split(/[^가-힣A-Za-z]+/);
    const word = words.find((t) => CARRIER_WORD.test(t)) ?? words.find((t) => UNKNOWN_CARRIER.test(t));
    const plain = !words.filter((t) => t !== word).join(" ").replace(FILLER, ""); // 다른 말(모르는 이름 등)이 없는 줄
    // 이름과 번호가 다른 줄이면 사이에 다른 말이 없을 때만 잇는다. 모르는 사람의 번호를 앞사람에게 붙이지 않게.
    if (here.length) { near = here; once = undefined; } else if (!plain) { near = []; once = undefined; }
    if (word) {
      const c = CARRIER_WORD.test(word) ? normalizeCarrier(word) : null;
      if (nums.length || near.length) once = c;
      else header = out.some((l) => !l.carrier) ? null : c; // 번호 뒤에 택배사를 적는 글이면 다음 줄 것으로 읽지 않는다
    }
    if (!nums.length) return;
    // 받는 분이 안 적혔어도 기다리는 발주가 하나뿐이고 다른 말이 없으면 그 발주다.
    const who = near.length ? near : waiting.length === 1 && plain ? waiting : [];
    if (!who.length) numberFirst = true;
    const carrier = once === undefined ? header : once;
    const bad = nums.length > 1 ? "한 줄에 번호가 여러 개라 고를 수 없어요" : numberFirst && !here.length && who.length ? "번호가 앞사람 것인지 뒷사람 것인지 알 수 없어요. 이름과 번호를 한 줄에 적어 주세요" : !who.length ? "받는 분을 찾지 못했어요. 이름이나 주문번호를 같이 적어 주세요"
      : who.length > 1 ? "이름이 같은 주문이 여러 건이라 고를 수 없어요. 주문번호를 같이 적어 주세요" : undefined;
    out.push({ line: i + 1, orderNo: who.length === 1 ? who[0].orderNo : "", name: who[0]?.name ?? "", phone: "", carrier, carrierRaw: "", tracking: nums[0], bad });
    near = []; once = undefined;
  });
  // 같은 번호가 서로 다른 주문에 붙었거나 한 주문에 번호가 둘이면 어느 쪽이 맞는지 모른다.
  const good = out.filter((l) => !l.bad);
  for (const l of good) if (good.some((x) => (x.tracking === l.tracking) !== (x.orderNo === l.orderNo))) l.bad = "송장번호와 받는 분이 하나로 맞지 않아요. 직접 확인해 주세요";
  return out;
}

/** 공급처 양식 파일에서 양식을 뽑는다: 머리줄 위 안내 줄, 칸, 형식, 시트 이름. */
export function templateFrom(book: Book): Template {
  for (const s of book.sheets) {
    const hi = findHeader(s.rows);
    if (hi < 0) continue;
    const columns = guessColumns(s.rows[hi]);
    const pre = s.rows.slice(0, hi).map((r) => r.map(norm));
    return { columns, pre: pre.length ? pre : undefined, format: book.format, sheet: s.name };
  }
  throw new Error("양식 파일에서 받는분·주소 같은 칸 이름을 못 찾았어요. 칸 이름이 있는 줄이 맨 위 10줄 안에 있어야 해요");
}

/** 발주서 파일 응답. 한글 파일 이름은 filename* 로 준다. */
export const fileResponse = (f: { data: Buffer; type: string; ext: string; filename: string; count: number }) =>
  new Response(new Uint8Array(f.data), {
    headers: {
      "content-type": f.type, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-sheet-count": String(f.count),
      "content-disposition": `attachment; filename="order.${f.ext}"; filename*=UTF-8''${encodeURIComponent(f.filename)}`,
    },
  });
