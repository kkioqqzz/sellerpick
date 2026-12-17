import { syncAllSellers } from "@/lib/orders";
import { cronAuthorized } from "@/lib/ops";

// 정기 실행(예: 10분마다)용. Authorization: Bearer $CRON_SECRET
export async function POST(req: Request) {
  if (!cronAuthorized(req)) return new Response("unauthorized", { status: 401 });
  return Response.json(await syncAllSellers());
}
