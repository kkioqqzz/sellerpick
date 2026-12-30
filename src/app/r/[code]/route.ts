import { NextResponse, type NextRequest } from "next/server";
import { REF_COOKIE, refCookie, toSource, trackClick } from "@/lib/marketers";

// 마케터 전용 링크 /r/<코드>?s=<SNS>. 클릭을 세고 30일 쿠키를 남긴 뒤 가입 화면으로 보낸다.
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toLowerCase();
  const source = toSource(req.nextUrl.searchParams.get("s"));
  const res = new NextResponse(null, { status: 302, headers: { location: "/signup", "cache-control": "no-store" } });
  if (req.method === "GET" && (await trackClick(code, source, req.cookies.get(REF_COOKIE)?.value, req.headers.get("user-agent") ?? ""))) {
    res.cookies.set(refCookie(code, source));
  }
  return res;
}
