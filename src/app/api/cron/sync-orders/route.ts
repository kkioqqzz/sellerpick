import { syncAllSellers } from "@/lib/orders";
import { cronAuthorized, releaseStuck } from "@/lib/ops";

// 정기 실행(5분마다)용. Authorization: Bearer $CRON_SECRET
export async function POST(req: Request) {
  if (!cronAuthorized(req)) return new Response("unauthorized", { status: 401 });
  await releaseStuck().catch((e) => console.error("멈춘 작업 풀기 실패", e));
  return Response.json(await syncAllSellers());
}
