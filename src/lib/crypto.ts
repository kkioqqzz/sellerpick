import crypto from "node:crypto";

// 판매처 토큰 암호화(AES-256-GCM). APP_SECRET_KEY 는 32바이트 hex.
function key() {
  const k = Buffer.from(process.env.APP_SECRET_KEY ?? "", "hex");
  if (k.length !== 32) throw new Error("APP_SECRET_KEY must be 64 hex chars");
  return k;
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}

export function decrypt(enc: string): string {
  const [iv, tag, data] = enc.split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pw, salt);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split("$");
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(pw, Buffer.from(salt, "base64"));
  return crypto.timingSafeEqual(expected, actual);
}

const scrypt = (pw: string, salt: Buffer) =>
  new Promise<Buffer>((res, rej) => crypto.scrypt(pw, salt, 64, (e, k) => (e ? rej(e) : res(k))));

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
