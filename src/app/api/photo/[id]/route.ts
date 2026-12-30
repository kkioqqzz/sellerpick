import { photoData } from "@/lib/photos";

// 셀러 사진·연출 컷. 테무와 학스필드가 가져가야 해서 로그인 없이 열고, id(uuid)를 아는 사람만 볼 수 있다.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const data = await photoData((await params).id);
  if (!data) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'",
    },
  });
}
