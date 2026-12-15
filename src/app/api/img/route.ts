import { requireSeller } from "@/lib/auth";
import { safeFetch } from "@/lib/safe-fetch";

// 공급사 이미지를 우리 주소로 보여 준다. 화면에서 상세페이지를 이미지로 내려받을 때 다른 사이트 이미지는 막히기 때문.
// 로그인한 셀러만, 공개 주소만, 그림 파일만(SVG는 스크립트가 들 수 있어 뺌).
const IMAGE = /^image\/(?:png|jpe?g|webp|gif|avif)\b/i;

export async function GET(req: Request) {
  await requireSeller();
  const u = new URL(req.url).searchParams.get("u") ?? "";
  try {
    const r = await safeFetch(u, 10_000_000);
    if (!IMAGE.test(r.type)) return new Response(null, { status: 415 });
    return new Response(new Uint8Array(r.body), {
      headers: {
        "content-type": r.type, "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
