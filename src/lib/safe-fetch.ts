import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

// 셀러가 넣은 주소를 서버가 대신 여는 곳이라, 내부망·로컬 주소로 가는 요청을 막는다.
const BLOCKED = new net.BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) BLOCKED.addSubnet(a, p, "ipv4");
for (const [a, p] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) BLOCKED.addSubnet(a, p, "ipv6");

export function isPublicAddress(ip: string): boolean {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped) return isPublicAddress(mapped);
  return !BLOCKED.check(ip, net.isIP(ip) === 6 ? "ipv6" : "ipv4");
}

function publicUrl(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("http(s) 주소만 쓸 수 있어요");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && !isPublicAddress(host)) throw new Error("열 수 없는 주소예요"); // 숫자 주소는 아래 lookup 을 거치지 않는다
  return url;
}

/** 이름을 찾은 그 주소로 바로 연결한다. 확인한 뒤 다시 찾는 틈에 내부망 주소로 바꿔치기(DNS 리바인딩)하지 못한다. */
const publicLookup: net.LookupFunction = (host, opts, done) => dns.lookup(host, { ...opts, all: true }, (e, ips) => {
  if (e || !ips.length || !ips.every((x) => isPublicAddress(x.address))) return done(e ?? new Error("열 수 없는 주소예요"), "");
  if (opts.all) done(null, ips); else done(null, ips[0].address, ips[0].family);
});

export const get = (url: URL, signal: AbortSignal, lookup = publicLookup) => new Promise<http.IncomingMessage>((ok, no) => {
  (url.protocol === "https:" ? https : http).get(url, { lookup, signal, agent: false, headers: {
    "user-agent": "Mozilla/5.0 (compatible; SellerPick/1.0)", "accept-language": "ko-KR,ko;q=0.9", accept: "*/*", "accept-encoding": "gzip, br",
  } }, ok).on("error", no);
});

export async function readBody(res: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  const enc = res.headers["content-encoding"], un = enc === "gzip" ? zlib.createGunzip() : enc === "br" ? zlib.createBrotliDecompress() : null;
  if (un) { res.on("error", (e) => un.destroy(e)); res.pipe(un); }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of un ?? res) {
      size += chunk.length;
      if (size > maxBytes) throw new Error("페이지가 너무 커요");
      chunks.push(chunk);
    }
  } finally { res.destroy(); }
  return Buffer.concat(chunks);
}

export async function safeFetch(raw: string, maxBytes = 3_000_000): Promise<{ url: string; body: Buffer; type: string }> {
  let url = publicUrl(raw);
  for (let hop = 0; hop < 4; hop++) {
    const res = await get(url, AbortSignal.timeout(10_000)), status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      url = publicUrl(new URL(res.headers.location, url).href);
      continue;
    }
    if (status < 200 || status >= 300) { res.destroy(); throw new Error(`페이지를 열지 못했어요 (HTTP ${status})`); }
    return { url: url.href, body: await readBody(res, maxBytes), type: res.headers["content-type"] ?? "" };
  }
  throw new Error("이동이 너무 많은 주소예요");
}
