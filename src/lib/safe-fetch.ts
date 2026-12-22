import dns from "node:dns/promises";
import net from "node:net";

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

export async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("http(s) 주소만 쓸 수 있어요");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((r) => r.address);
  if (!ips.length || !ips.every(isPublicAddress)) throw new Error("열 수 없는 주소예요");
  return url;
}

// shortcut: DNS를 확인한 뒤 fetch가 다시 조회하므로 DNS 리바인딩은 못 막음. 운영 전 고정 IP 연결(undici dispatcher)로 교체.
export async function safeFetch(raw: string, maxBytes = 3_000_000): Promise<{ url: string; body: Buffer; type: string }> {
  let url = await assertPublicUrl(raw);
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
      headers: { "user-agent": "Mozilla/5.0 (compatible; SellerPick/1.0)", "accept-language": "ko-KR,ko;q=0.9" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = await assertPublicUrl(new URL(res.headers.get("location")!, url).href);
      continue;
    }
    if (!res.ok) throw new Error(`페이지를 열지 못했어요 (HTTP ${res.status})`);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      if (size > maxBytes) throw new Error("페이지가 너무 커요");
      chunks.push(Buffer.from(chunk));
    }
    return { url: url.href, body: Buffer.concat(chunks), type: res.headers.get("content-type") ?? "" };
  }
  throw new Error("이동이 너무 많은 주소예요");
}
