import { NextResponse, type NextRequest } from "next/server";
import { verifyEmail } from "@/lib/ops";

// 메일의 확인 링크. 로그인하지 않은 기기에서 눌러도 된다.
export async function GET(req: NextRequest) {
  const ok = await verifyEmail(req.nextUrl.searchParams.get("token") ?? "");
  const to = ok ? "/?verified=1" : `/?error=${encodeURIComponent("확인 링크가 맞지 않아요. 앱에서 다시 보내 주세요")}`;
  return new NextResponse(null, { status: 302, headers: { location: to, "cache-control": "no-store" } });
}
