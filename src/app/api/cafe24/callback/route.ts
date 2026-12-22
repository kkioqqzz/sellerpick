import { cookies } from "next/headers";
import { currentSeller } from "@/lib/auth";
import { decrypt, encrypt } from "@/lib/crypto";
import { withSeller } from "@/lib/db";
import { cafe24Exchange } from "@/lib/markets-more";

// 카페24 동의 화면에서 돌아오는 곳. 쿠키의 state 가 맞을 때만 코드를 토큰으로 바꾼다(쇼핑몰 아이디는 우리가 저장해 둔 값만 쓴다).
export async function GET(req: Request) {
  const s = await currentSeller();
  const base = process.env.APP_URL ?? new URL(req.url).origin;
  if (!s) return Response.redirect(`${base}/login`);
  const back = (q: string) => Response.redirect(`${base}/settings?${q}#cafe24`);
  const q = new URL(req.url).searchParams, jar = await cookies(), state = jar.get("sp_cafe24")?.value;
  jar.delete({ name: "sp_cafe24", path: "/api/cafe24" });
  const code = q.get("code");
  if (!code || !state || q.get("state") !== state) return back(`error=${encodeURIComponent("카페24 연결을 마치지 못했어요. 다시 눌러 주세요")}`);
  try {
    const [r] = await withSeller(s.id, (tx) => tx`select creds_enc from store_connections where platform = 'cafe24'`);
    const tokens = await cafe24Exchange(JSON.parse(decrypt(r.creds_enc)).mallId, { code });
    await withSeller(s.id, (tx) => tx`
      update store_connections set creds_enc = ${encrypt(JSON.stringify(tokens))}, test_mode = false, last_sync_error = null, updated_at = now() where platform = 'cafe24'`);
    return back("saved=1");
  } catch (e) {
    console.error("카페24 연결 실패", (e as Error).message);
    return back(`error=${encodeURIComponent("카페24 연결을 마치지 못했어요. 쇼핑몰 아이디를 확인하고 다시 눌러 주세요")}`);
  }
}
