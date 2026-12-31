import { NextResponse, type NextRequest } from "next/server";
import { REF_COOKIE, detectSource, refCookie, trackClick } from "@/lib/marketers";

// 마케터 링크 /r/<코드>. 어디에 올려도 이 주소 하나다. 클릭을 세고, 쿠키와 가입 주소(?r=)에 같은 표를 남겨 가입까지 잇는다.
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const ua = req.headers.get("user-agent") ?? "";
  const source = detectSource(req.nextUrl.searchParams.get("s"), req.headers.get("referer"), ua);
  const token = req.method === "GET" ? await trackClick((await params).code, source, req.cookies.get(REF_COOKIE)?.value, ua) : null;
  const res = new NextResponse(null, { status: 302, headers: { location: token ? `/signup?r=${token}` : "/signup", "cache-control": "no-store" } });
  if (token) res.cookies.set(refCookie(token));
  return res;
}
