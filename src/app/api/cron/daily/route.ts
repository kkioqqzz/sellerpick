import { cronAuthorized, dailyMaintenance } from "@/lib/ops";

// 하루 한 번(예: 새벽 4시)용: 끝난 요금제 무료로, 만료 세션·재설정 링크 정리, 보관 기간 지난 고객 정보 지우기.
export async function POST(req: Request) {
  if (!cronAuthorized(req)) return new Response("unauthorized", { status: 401 });
  return Response.json(await dailyMaintenance());
}
