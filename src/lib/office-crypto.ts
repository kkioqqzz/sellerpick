import crypto from "node:crypto";
import CFB from "cfb";

/** 비밀번호가 걸린 엑셀(스마트스토어 주문 파일 등). 비밀번호를 받아야 열 수 있다. */
export class PasswordNeeded extends Error {
  constructor(public wrong = false) {
    super(wrong ? "엑셀 비밀번호가 맞지 않아요" : "비밀번호가 걸린 엑셀이에요. 비밀번호를 넣고 다시 올려 주세요");
  }
}

const isCfb = (b: Buffer) => b.length > 8 && b.readUInt32LE(0) === 0xe011cfd0 && b.readUInt32LE(4) === 0xe11ab1a1;

/** 암호 걸린 OOXML(xlsx)이면 EncryptionInfo·EncryptedPackage 를 돌려준다. 아니면 null. */
export function encryptedParts(buf: Buffer) {
  if (!isCfb(buf)) return null;
  let c: CFB.CFB$Container;
  try { c = CFB.read(buf, { type: "buffer" }); } catch { return null; } // 망가진 파일은 아래에서 xls 로 안내한다
  const info = CFB.find(c, "EncryptionInfo"), pkg = CFB.find(c, "EncryptedPackage");
  return info && pkg ? { info: Buffer.from(info.content as Uint8Array), pkg: Buffer.from(pkg.content as Uint8Array) } : null;
}

const HASH: Record<string, string> = { SHA1: "sha1", SHA256: "sha256", SHA384: "sha384", SHA512: "sha512" };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const fit = (b: Buffer, n: number, pad: number) => (b.length >= n ? b.subarray(0, n) : Buffer.concat([b, Buffer.alloc(n - b.length, pad)]));
const aes = (mode: "cbc" | "ecb", key: Buffer, iv: Buffer | null, data: Buffer) => {
  const d = crypto.createDecipheriv(`aes-${key.length * 8}-${mode}`, key, iv);
  d.setAutoPadding(false);
  return Buffer.concat([d.update(data), d.final()]);
};

/** ECMA-376 암호(Agile: Excel 2010 이후 / Standard: Excel 2007)를 풀어 원래 xlsx 를 돌려준다. */
export function decryptOffice(buf: Buffer, password: string): Buffer {
  const parts = encryptedParts(buf);
  if (!parts) return buf;
  if (!password) throw new PasswordNeeded();
  const { info, pkg } = parts;
  const size = Number(pkg.readBigUInt64LE(0));
  const major = info.readUInt16LE(0), minor = info.readUInt16LE(2);
  const pw = Buffer.from(password, "utf16le");
  const out = major === 4 && minor === 4 ? agile(info, pkg, pw) : standard(info, pkg, pw);
  return out.subarray(0, size);
}

function agile(info: Buffer, pkg: Buffer, pw: Buffer) {
  const xml = info.subarray(8).toString("utf8");
  const attr = (tag: string, name: string) => xml.match(new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*\\s${name}="([^"]*)"`))?.[1] ?? "";
  const kd = { salt: Buffer.from(attr("keyData", "saltValue"), "base64"), hash: HASH[attr("keyData", "hashAlgorithm")], block: +attr("keyData", "blockSize") };
  const ek = {
    salt: Buffer.from(attr("encryptedKey", "saltValue"), "base64"), hash: HASH[attr("encryptedKey", "hashAlgorithm")],
    spin: +attr("encryptedKey", "spinCount"), bits: +attr("encryptedKey", "keyBits"), block: +attr("encryptedKey", "blockSize"),
    verIn: Buffer.from(attr("encryptedKey", "encryptedVerifierHashInput"), "base64"),
    verHash: Buffer.from(attr("encryptedKey", "encryptedVerifierHashValue"), "base64"),
    key: Buffer.from(attr("encryptedKey", "encryptedKeyValue"), "base64"),
  };
  if (!kd.hash || !ek.hash) throw new Error("이 엑셀 암호 방식은 아직 못 열어요. 엑셀에서 비밀번호를 풀고 저장해 올려 주세요");
  const H = (...b: Buffer[]) => crypto.createHash(ek.hash).update(Buffer.concat(b)).digest();
  let h = H(ek.salt, pw);
  for (let i = 0; i < ek.spin; i++) h = H(u32(i), h);
  const keyFor = (block: string) => fit(H(h, Buffer.from(block, "hex")), ek.bits / 8, 0x36);
  const iv = fit(ek.salt, ek.block, 0x36);
  const verIn = aes("cbc", keyFor("fea7d2763b4b9e79"), iv, ek.verIn).subarray(0, 16);
  const verHash = aes("cbc", keyFor("d7aa0f6d3061344e"), iv, ek.verHash);
  if (!H(verIn).equals(verHash.subarray(0, H(verIn).length))) throw new PasswordNeeded(true);
  const secret = aes("cbc", keyFor("146e0be7abacd0d6"), iv, ek.key).subarray(0, ek.bits / 8);
  const data = pkg.subarray(8), chunks: Buffer[] = [];
  for (let i = 0, off = 0; off < data.length; i++, off += 4096) {
    const seg = data.subarray(off, off + 4096);
    const segIv = fit(crypto.createHash(kd.hash).update(Buffer.concat([kd.salt, u32(i)])).digest(), kd.block, 0x36);
    chunks.push(aes("cbc", secret, segIv, seg));
  }
  return Buffer.concat(chunks);
}

function standard(info: Buffer, pkg: Buffer, pw: Buffer) {
  const headerSize = info.readUInt32LE(8);
  const header = info.subarray(12, 12 + headerSize);
  const bits = header.readUInt32LE(16);
  const v = info.subarray(12 + headerSize);
  const salt = v.subarray(4, 20), verifier = v.subarray(20, 36), verifierHash = v.subarray(40, 72);
  const sha1 = (...b: Buffer[]) => crypto.createHash("sha1").update(Buffer.concat(b)).digest();
  let h = sha1(salt, pw);
  for (let i = 0; i < 50000; i++) h = sha1(u32(i), h);
  const hf = sha1(h, u32(0));
  const x = (c: number) => sha1(Buffer.from(Buffer.alloc(64, c).map((b, i) => (i < hf.length ? b ^ hf[i] : b))));
  const key = Buffer.concat([x(0x36), x(0x5c)]).subarray(0, bits / 8);
  const plainVer = aes("ecb", key, null, verifier);
  if (!sha1(plainVer).equals(aes("ecb", key, null, verifierHash).subarray(0, 20))) throw new PasswordNeeded(true);
  const data = pkg.subarray(8);
  return aes("ecb", key, null, data.subarray(0, data.length - (data.length % 16)));
}
