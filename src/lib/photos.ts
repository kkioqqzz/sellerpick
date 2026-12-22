import sharp from "sharp";
import { sql, type Tx } from "./db";

// 셀러가 올린 사진과 연출 컷은 /api/photo/<id> 로 저장한다(테이블 photos, 006_photos.sql).
export const MAX_PHOTOS = 10;
const MAX_BYTES = 15_000_000;
const PHOTO_PATH = /^\/api\/photo\/([0-9a-f-]{36})$/i;

export const isPhotoPath = (u: string) => PHOTO_PATH.test(u);

/** 폰 사진을 상세페이지용으로: 방향을 바로잡고 긴 변 2000px JPEG로. 위치 같은 메타데이터는 sharp가 기본으로 버린다. */
export async function toJpeg(input: Buffer): Promise<Buffer> {
  if (input.length > MAX_BYTES) throw new Error("사진 한 장이 너무 커요(15MB까지)");
  try {
    return await sharp(input, { limitInputPixels: 60_000_000 })
      .rotate().resize(2000, 2000, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
  } catch {
    throw new Error("사진을 읽지 못했어요. JPG·PNG·WEBP 사진으로 올려 주세요");
  }
}

export async function savePhotos(tx: Tx, sellerId: string, jpegs: Buffer[]): Promise<string[]> {
  const paths: string[] = [];
  for (const data of jpegs) {
    const [r] = await tx<{ id: string }[]>`insert into photos (seller_id, data) values (${sellerId}, ${data}) returning id`;
    paths.push(`/api/photo/${r.id}`);
  }
  return paths;
}

/** 로그인 없이 읽는다: 테무·학스필드·AI가 가져가는 사진이라서. */
export async function photoData(pathOrId: string): Promise<Buffer | null> {
  const id = pathOrId.match(PHOTO_PATH)?.[1] ?? (/^[0-9a-f-]{36}$/i.test(pathOrId) ? pathOrId : null);
  if (!id) return null;
  const [r] = await sql<{ data: Buffer }[]>`select data from photos where id = ${id}`;
  return r?.data ?? null;
}

/** 바깥(테무·학스필드)에 넘길 주소. 우리 사진은 APP_URL을 붙인다. */
export function publicUrl(u: string): string {
  if (!isPhotoPath(u)) return u;
  const base = process.env.APP_URL;
  if (!base) throw new Error("APP_URL 설정이 없어 올린 사진 주소를 만들 수 없어요. 운영자에게 알려 주세요.");
  return base.replace(/\/$/, "") + u;
}
