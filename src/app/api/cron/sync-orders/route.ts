import crypto from "node:crypto";
import { syncAllSellers } from "@/lib/orders";

// 정기 실행(예: 10분마다)용. Authorization: Bearer $CRON_SECRET
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (!secret || got.length !== want.length || !crypto.timingSafeEqual(got, want)) return new Response("unauthorized", { status: 401 });
  return Response.json(await syncAllSellers());
}
