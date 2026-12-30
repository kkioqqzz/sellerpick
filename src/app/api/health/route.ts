import { sql } from "@/lib/db";

// 배포한 곳의 상태 확인용. DB까지 닿으면 200.
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    await sql`select 1`;
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
