import CFB from "cfb";

// 옛 엑셀(xls: 엑셀 97~2003 의 BIFF8, 엑셀 5·95 의 BIFF5)에서 글자와 숫자만 읽는다. 택배사·쇼핑몰 프로그램이 아직 이 형식으로 내보낸다.

type Cell = string | number | Date;
type Rec = { type: number; parts: Buffer[] }; // parts: 본문 + 이어진 CONTINUE 조각들

function records(b: Buffer): { at: number; rec: Rec }[] {
  const out: { at: number; rec: Rec }[] = [];
  for (let p = 0; p + 4 <= b.length;) {
    const type = b.readUInt16LE(p), len = b.readUInt16LE(p + 2), body = b.subarray(p + 4, p + 4 + len);
    if (type === 0x3c && out.length) out[out.length - 1].rec.parts.push(body);
    else out.push({ at: p, rec: { type, parts: [body] } });
    p += 4 + len;
  }
  return out;
}

const utf16 = (b: Buffer, wide: boolean) => (wide ? b.toString("utf16le") : b.toString("latin1"));

/** 공유 글자표. 글자 하나가 조각 경계에 걸리면 다음 조각은 1·2바이트 표시부터 다시 시작한다. */
function sharedStrings(parts: Buffer[]): string[] {
  let k = 0, p = 8;
  const more = () => { while (k < parts.length && p >= parts[k].length) { p -= parts[k].length; k++; } return k < parts.length; };
  const byte = () => (more() ? parts[k][p++] : 0);
  const u16 = () => byte() | (byte() << 8);
  const total = parts[0].readUInt32LE(4), out: string[] = [];
  while (out.length < total && more()) {
    let left = u16(), flags = byte(), text = "";
    const runs = flags & 8 ? u16() : 0, ext = flags & 4 ? u16() | (u16() << 16) : 0;
    while (left > 0) {
      if (p >= parts[k].length) { if (++k >= parts.length) break; p = 0; flags = parts[k][p++]; }
      const wide = !!(flags & 1), n = Math.min(left, wide ? (parts[k].length - p) >> 1 : parts[k].length - p);
      if (n <= 0) break;
      text += utf16(parts[k].subarray(p, p + (wide ? n * 2 : n)), wide);
      p += wide ? n * 2 : n; left -= n;
    }
    p += runs * 4 + Math.max(0, ext);
    out.push(text);
  }
  return out;
}

const rk = (v: number) => {
  const b = Buffer.alloc(8);
  b.writeInt32LE(v & ~3, 4);
  const n = v & 2 ? v >> 2 : b.readDoubleLE(0);
  return v & 1 ? n / 100 : n;
};

export function readXls(buf: Buffer): { name: string; rows: Cell[][] }[] {
  const cfb = CFB.read(buf, { type: "buffer" }), entry = CFB.find(cfb, "Workbook") ?? CFB.find(cfb, "Book");
  if (!entry?.content) throw new Error("no workbook");
  const recs = records(Buffer.from(entry.content as Uint8Array)), old = recs[0]?.rec.type === 0x809 && recs[0].rec.parts[0].readUInt16LE(0) < 0x600;
  // 칸 안의 글자: BIFF8 은 1·2바이트 표시가 붙은 유니코드, BIFF5 는 한국어 윈도 코드(CP949).
  const str = (b: Buffer, p: number, size: 1 | 2) => {
    const n = size === 1 ? b[p] : b.readUInt16LE(p); p += size;
    if (old) return new TextDecoder("euc-kr").decode(b.subarray(p, p + n));
    const wide = !!(b[p] & 1); p++;
    return utf16(b.subarray(p, p + (wide ? n * 2 : n)), wide);
  };
  let sst: string[] = [], from1904 = false;
  const names = new Map<number, string>(), xfs: number[] = [], dateFmt = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
  const sheets: { name: string; rows: Cell[][] }[] = [];
  let sheet: Cell[][] | null = null, formula: [number, number] | null = null;
  const put = (r: number, c: number, v: Cell) => { if (sheet) (sheet[r] ??= [])[c] = v; };
  const num = (r: number, c: number, xf: number, v: number) =>
    put(r, c, dateFmt.has(xfs[xf]) && v >= 1 ? new Date(Math.round((v + (from1904 ? 1462 : 0) - 25569) * 86400) * 1000) : v);
  for (const { at, rec: { type, parts } } of recs) {
    const b = parts[0];
    if (type === 0x809) { if (names.has(at)) sheets.push({ name: names.get(at)!, rows: (sheet = []) }); }
    else if (type === 0x0a) sheet = null;
    else if (type === 0x2f) throw new Error("password");
    else if (type === 0x85) { if (b[5] === 0) names.set(b.readUInt32LE(0), str(b, 6, 1)); } // 차트·매크로 시트는 뺀다
    else if (type === 0xfc) sst = sharedStrings(parts);
    else if (type === 0x22) from1904 = b.readUInt16LE(0) === 1;
    else if (type === 0xe0) xfs.push(b.readUInt16LE(2));
    else if (type === 0x41e) { if (/[ymd]/i.test(str(b, 2, old ? 1 : 2).replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""))) dateFmt.add(b.readUInt16LE(0)); }
    else if (type === 0x207) { if (formula) put(...formula, str(b, 0, 2)); }
    else if ([0xfd, 0x204, 0xd6, 0x203, 0x27e, 0xbd, 0x06].includes(type)) {
      const r = b.readUInt16LE(0), c = b.readUInt16LE(2), xf = b.readUInt16LE(4);
      if (type === 0xfd) put(r, c, sst[b.readUInt32LE(6)] ?? "");
      else if (type === 0x204 || type === 0xd6) put(r, c, str(b, 6, 2));
      else if (type === 0x203) num(r, c, xf, b.readDoubleLE(6));
      else if (type === 0x27e) num(r, c, xf, rk(b.readInt32LE(6)));
      else if (type === 0xbd) for (let i = 0; 4 + i * 6 + 6 <= b.length - 2; i++) num(r, c + i, b.readUInt16LE(4 + i * 6), rk(b.readInt32LE(6 + i * 6)));
      else if (b.readUInt16LE(12) === 0xffff) formula = b[6] === 0 ? [r, c] : null; // 글자 결과는 바로 뒤 STRING 에 온다
      else num(r, c, xf, b.readDoubleLE(6));
    }
  }
  return sheets.map((s) => ({ name: s.name, rows: Array.from(s.rows, (r) => Array.from(r ?? [], (v) => v ?? "")) }));
}
