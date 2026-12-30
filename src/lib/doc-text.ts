// 공급사가 준 문구 파일에서 글만 뽑는다: 한글(hwp 5.x)과 txt.
import { inflateRawSync } from "node:zlib";
import CFB from "cfb";

const MAX_BYTES = 10_000_000;
const PARA_TEXT = 67; // HWPTAG_BEGIN(16) + 51

/** 파일 이름으로 종류를 보고 글을 돌려준다. 못 읽는 종류는 알려 준다. */
export async function readDocText(name: string, data: Buffer): Promise<string> {
  if (data.length > MAX_BYTES) throw new Error("문구 파일이 너무 커요(10MB까지)");
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "txt") return data.toString("utf8").replace(/^﻿/, "").trim();
  if (ext === "hwp") return readHwp(data);
  throw new Error("문구 파일은 hwp나 txt로 올려 주세요 (hwpx·docx는 한글·워드에서 다른 이름으로 저장해 주세요)");
}

/** 한글 5.x: OLE 묶음 안 BodyText/Section* 레코드 중 문단 글자(PARA_TEXT)만 모은다. */
export function readHwp(data: Buffer): string {
  let doc: CFB.CFB$Container;
  try {
    doc = CFB.read(data, { type: "buffer" });
  } catch {
    throw new Error("한글 파일을 읽지 못했어요. 한글 2002 이후 버전(hwp)으로 저장해 주세요");
  }
  const header = CFB.find(doc, "FileHeader")?.content as Uint8Array | undefined;
  if (!header || Buffer.from(header).subarray(0, 17).toString() !== "HWP Document File") throw new Error("한글 파일이 아니에요");
  const flags = Buffer.from(header).readUInt32LE(36);
  if (flags & 0b10) throw new Error("암호가 걸린 한글 파일은 읽을 수 없어요");
  if (flags & 0b100) throw new Error("배포용 한글 파일은 읽을 수 없어요. 일반 문서로 저장해 주세요");
  const compressed = (flags & 1) === 1;

  const sections = doc.FullPaths
    .map((p, i) => ({ p, i, n: Number(p.match(/BodyText\/Section(\d+)$/)?.[1]) }))
    .filter((x) => Number.isInteger(x.n))
    .sort((a, b) => a.n - b.n);
  const paras: string[] = [];
  for (const s of sections) {
    let buf = Buffer.from(doc.FileIndex[s.i].content as Uint8Array);
    if (compressed) buf = inflateRawSync(buf);
    for (let at = 0; at + 4 <= buf.length;) {
      const h = buf.readUInt32LE(at);
      let size = h >>> 20;
      at += 4;
      if (size === 0xfff) { size = buf.readUInt32LE(at); at += 4; }
      if ((h & 0x3ff) === PARA_TEXT) paras.push(paraText(buf.subarray(at, at + size)));
      at += size;
    }
  }
  return paras.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// 글자 사이에 낀 조종 문자: 0·10·13·24~31은 한 칸, 나머지 1~23은 여덟 칸(표·그림 같은 개체 자리)이다.
function paraText(b: Buffer): string {
  let out = "";
  for (let i = 0; i + 1 < b.length;) {
    const c = b.readUInt16LE(i);
    if (c >= 32) { out += String.fromCharCode(c); i += 2; continue; }
    if (c === 0 || c === 13 || c >= 24) { i += 2; continue; }
    if (c === 10) { out += "\n"; i += 2; continue; }
    if (c === 9) out += "\t";
    i += 16;
  }
  return out;
}
