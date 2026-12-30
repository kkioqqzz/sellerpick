import { sql, withSeller, type Tx } from "./db";
import { decrypt } from "./crypto";
import { grant, monthlyTopUp, spend, settle } from "./credits";
import { SHOT_PLACES, addConcept, cleanPhotoIndexes, generateDetailPage, placeShot, referenceConcept, reviseDetailPage, type Detail } from "./detail-page";
import { publicUrl, savePhotos, toJpeg } from "./photos";
import { safeFetch } from "./safe-fetch";
import { requestShot, waitShot } from "./staging";
import { importFromUrl, isDomeggook } from "./import-product";
import { draftFromMall } from "./wholesale";
import { CREDIT_COST, hasFeature, type PlanId } from "./plans";
import { appCreds, uploadListing } from "./temu";
import { rewardInviter } from "./invites";

export type Product = {
  id: string; supplier_id: string | null; supplier_code: string; title: string; source_url: string | null; price_krw: number | null; cost_krw: number | null;
  stock: number; images: string[]; source_text: string; pitch: string; detail: Detail | null; revisions: number; mall_alert: string | null;
  status: "draft" | "generated" | "uploading" | "uploaded" | "upload_failed";
  temu_goods_id: string | null; temu_error: string | null; created_at: Date; updated_at: Date;
};

export const listProducts = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx<Product[]>`select * from products order by created_at desc limit 200`);

export const getProduct = (sellerId: string, id: string) =>
  withSeller(sellerId, async (tx) => (await tx<Product[]>`select * from products where id = ${id}`)[0] ?? null);

export async function createFromUrl(sellerId: string, url: string): Promise<string> {
  const m = isDomeggook(url) ? await draftFromMall(sellerId, url) : null;
  if (m) return withSeller(sellerId, async (tx) => (await tx`
    insert into products (seller_id, source_url, title, cost_krw, images, source_text, supplier_id, supplier_code)
    values (${sellerId}, ${url}, ${m.title || "이름 없는 상품"}, ${m.costKrw}, ${tx.json(m.images)}, ${m.text}, ${m.supplierId}, ${m.code}) returning id`)[0].id);
  const d = await importFromUrl(url);
  return withSeller(sellerId, async (tx) => {
    const [p] = await tx`
      insert into products (seller_id, source_url, title, price_krw, images, source_text)
      values (${sellerId}, ${d.url}, ${d.title || "이름 없는 상품"}, ${d.priceKrw}, ${tx.json(d.images)}, ${d.text})
      returning id`;
    return p.id;
  });
}

export type ProductFields = {
  title: string; priceKrw: number | null; costKrw: number | null; stock: number; images: string[]; sourceText: string;
  pitch?: string; supplierId?: string | null; supplierCode?: string;
};

// 공급사 id 는 RLS 안에서 다시 조회해서, 다른 셀러의 공급사를 붙이지 못하게 한다.
const ownSupplier = (tx: Tx, id: string | null | undefined) => tx`(select id from suppliers where id = ${id ?? null}::uuid)`;

export async function createManual(sellerId: string, f: ProductFields): Promise<string> {
  return withSeller(sellerId, async (tx) => {
    const [p] = await tx`
      insert into products (seller_id, title, price_krw, cost_krw, stock, images, source_text, pitch, supplier_id, supplier_code)
      values (${sellerId}, ${f.title}, ${f.priceKrw}, ${f.costKrw}, ${f.stock}, ${tx.json(f.images)}, ${f.sourceText}, ${f.pitch ?? ""},
        ${ownSupplier(tx, f.supplierId)}, ${f.supplierCode ?? ""})
      returning id`;
    return p.id;
  });
}

export async function updateProduct(sellerId: string, id: string, f: ProductFields, detail?: Detail | null) {
  await withSeller(sellerId, async (tx) => {
    const r = await tx`
    update products set title = ${f.title}, price_krw = ${f.priceKrw}, cost_krw = ${f.costKrw}, stock = ${f.stock},
      images = ${tx.json(f.images)}, source_text = ${f.sourceText}, pitch = ${f.pitch ?? ""}, supplier_id = ${ownSupplier(tx, f.supplierId)},
      supplier_code = coalesce(${f.supplierCode ?? null}, supplier_code), detail = coalesce(${detail ? tx.json(detail) : null}::jsonb, detail), updated_at = now(),
      mall_alert = null, mall_checked_at = null -- 고쳤으니 도매몰 값을 다시 견준다
    where id = ${id} and status <> 'uploading'`;
    // 아직 공급처로 안 나간 발주도 새 공급가로 맞춘다.
    if (r.count) await tx`
      update purchase_orders po set cost_krw = ${f.costKrw ?? 0} * o.quantity + po.ship_krw from orders o
      where o.id = po.order_id and o.product_id = ${id} and po.status = 'sent' and po.sheet_sent_at is null and po.payout_id is null`;
  });
}

export const savePitch = (sellerId: string, id: string, pitch: string) =>
  withSeller(sellerId, (tx) => tx`update products set pitch = ${pitch} where id = ${id}`);

/** 폰 사진 몇 장과 짧은 설명으로 상품을 만든다. 상품명은 비워도 된다(설명 첫머리로 임시 이름). */
export async function createFromPhotos(sellerId: string, f: { photos: Buffer[]; note: string; title: string; priceKrw: number | null }) {
  if (!f.photos.length) throw new Error("사진을 한 장 이상 올려 주세요");
  const jpegs = await Promise.all(f.photos.map(toJpeg));
  return withSeller(sellerId, async (tx) => {
    const images = await savePhotos(tx, sellerId, jpegs);
    const title = f.title || f.note.split("\n")[0].slice(0, 40) || "새 상품";
    const [r] = await tx<{ id: string }[]>`
      insert into products (seller_id, title, price_krw, images, source_text)
      values (${sellerId}, ${title}, ${f.priceKrw}, ${tx.json(images)}, ${f.note}) returning id`;
    return r.id;
  });
}

/**
 * AI가 계획한 연출 컷을 학스필드로 만들어 상품 사진 끝에 붙이고, 계획한 섹션 사진으로 건다.
 * 컷마다 크레딧을 먼저 받고, 못 만든 컷은 돌려준다. 셀러 사진(앞 3장)이 기준 사진이다.
 */
// shortcut: 컷을 다 만들 때까지(최대 4분) 요청을 붙잡고 있음(중간에 꺼지면 releaseStuck 이 크레딧을 돌려준다). 셀러가 많아지면 작업 큐로 옮긴다.
export async function makeShots(sellerId: string, plan: PlanId, id: string): Promise<{ made: number; failed: number }> {
  if (!hasFeature(plan, "detailPage")) throw new Error("요금제에서 상세페이지 기능이 꺼져 있어요");
  const p = await getProduct(sellerId, id);
  const shots = (p?.detail?.shots ?? []).filter((s) => (SHOT_PLACES as readonly string[]).includes(s.block));
  if (!p?.detail || !shots.length) throw new Error("만들 연출 컷이 없어요");
  if (!p.images.length) throw new Error("연출 컷은 상품 사진이 한 장 이상 있어야 만들어요.");
  // 워터마크·글자 박힌 사진은 기준으로 넘기지 않는다(새 컷에 그대로 옮겨 그려질 수 있어서)
  const refs = cleanPhotoIndexes(p.detail, p.images.length).slice(0, 3).map((i) => publicUrl(p.images[i]));
  if (!refs.length) throw new Error("연출 컷 기준으로 쓸 깨끗한 사진이 없어요(워터마크·글자 박힌 사진만 있어요).");
  const palette = p.detail.palette;
  const paid = await withSeller(sellerId, async (tx) => {
    await monthlyTopUp(tx, sellerId, plan);
    return spend(tx, sellerId, CREDIT_COST.shot * shots.length, "연출 컷", id, true);
  });
  const results = await Promise.allSettled(shots.map(async (s) => {
    const url = await waitShot((await requestShot(s, palette, refs)).status_url);
    return toJpeg((await safeFetch(url, 20_000_000)).body);
  }));
  const done = results.flatMap((r, i) => (r.status === "fulfilled" ? [{ shot: shots[i], jpeg: r.value }] : []));
  const failed = shots.length - done.length;
  await withSeller(sellerId, async (tx) => {
    if (await settle(tx, paid) && failed) await grant(tx, sellerId, CREDIT_COST.shot * failed, "연출 컷 실패 환불", id, "refund");
    if (!done.length) return;
    const paths = await savePhotos(tx, sellerId, done.map((x) => x.jpeg));
    const [row] = await tx<Product[]>`select images, detail from products where id = ${id} for update`;
    let images = row.images, detail = row.detail!;
    done.forEach((x, k) => { detail = placeShot(detail, x.shot, images.length); images = [...images, paths[k]]; });
    await tx`update products set images = ${tx.json(images)}, detail = ${tx.json(detail)}, updated_at = now() where id = ${id}`;
  });
  if (!done.length) throw (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason;
  return { made: done.length, failed };
}

/** 크레딧을 먼저 차감하고 생성한다. 생성이 실패하면 크레딧을 돌려준다. */
export async function generateDetail(sellerId: string, plan: PlanId, id: string) {
  if (!hasFeature(plan, "detailPage")) throw new Error("요금제에서 상세페이지 기능이 꺼져 있어요");
  const { p, paid } = await withSeller(sellerId, async (tx) => {
    const [row] = await tx<Product[]>`select * from products where id = ${id} for update`;
    if (!row) throw new Error("상품을 찾을 수 없어요");
    await monthlyTopUp(tx, sellerId, plan);
    return { p: row, paid: await spend(tx, sellerId, CREDIT_COST.detailPage, "상세페이지 생성", id, true) };
  });
  try {
    const detail = await generateDetailPage(input(p));
    await withSeller(sellerId, async (tx) => {
      await tx`
        update products set detail = ${tx.json(detail)}, revisions = 0,
          status = case when status in ('draft', 'upload_failed') then 'generated' else status end, updated_at = now()
        where id = ${id}`;
      await settle(tx, paid);
    });
  } catch (e) {
    await withSeller(sellerId, async (tx) => { if (await settle(tx, paid)) await grant(tx, sellerId, CREDIT_COST.detailPage, "상세페이지 생성 실패 환불", id, "refund"); });
    throw e;
  }
  await rewardInviter(sellerId, "activated");
}

const input = (p: Product) => ({ title: p.title, priceKrw: p.price_krw, pitch: p.pitch, text: p.source_text, images: p.images });

// 말로 고치기·레퍼런스 안은 크레딧 없이 상품당 20번까지(Haiku 5.5로 돌려 1번 원가 약 10원). 다시 만들면 새로 센다.
export const MAX_REVISIONS = 20;

/** 셀러가 말로 고쳐 달라고 한 것을 반영한다. 크레딧은 쓰지 않는다. */
export async function reviseDetail(sellerId: string, id: string, instruction: string) {
  const p = await withSeller(sellerId, async (tx) => {
    const [row] = await tx<Product[]>`
      update products set revisions = revisions + 1
      where id = ${id} and detail is not null and revisions < ${MAX_REVISIONS} and status <> 'uploading' returning *`;
    return row;
  });
  if (!p) throw new Error(`이 상품은 더 고칠 수 없어요 (말로 고치기는 상품당 ${MAX_REVISIONS}번, 다시 만들면 새로 시작해요)`);
  try {
    const detail = await reviseDetailPage(input(p), p.detail!, instruction);
    await withSeller(sellerId, (tx) => tx`update products set detail = ${tx.json(detail)}, updated_at = now() where id = ${id}`);
  } catch (e) {
    await withSeller(sellerId, (tx) => tx`update products set revisions = revisions - 1 where id = ${id}`);
    throw e;
  }
}

/** 레퍼런스 사진 한 장으로 안을 하나 더 만든다. 말로 고치기 한 번으로 센다. */
export async function referenceDetail(sellerId: string, id: string, photo: Buffer) {
  const ref = await toJpeg(photo);
  const p = await withSeller(sellerId, async (tx) => (await tx<Product[]>`
    update products set revisions = revisions + 1
    where id = ${id} and detail is not null and revisions < ${MAX_REVISIONS} and status <> 'uploading' returning *`)[0]);
  if (!p) throw new Error(`이 상품은 더 고칠 수 없어요 (말로 고치기·레퍼런스 안은 상품당 ${MAX_REVISIONS}번)`);
  try {
    const c = await referenceConcept(input(p), p.detail!, ref);
    await changeDetail(sellerId, id, (d) => addConcept(d, c));
  } catch (e) {
    await withSeller(sellerId, (tx) => tx`update products set revisions = revisions - 1 where id = ${id}`);
    throw e;
  }
}

/** 색조합·섹션 순서·글자 고치기처럼 AI 없이 상세페이지를 바꾼다. */
export async function changeDetail(sellerId: string, id: string, fn: (d: Detail) => Detail) {
  await withSeller(sellerId, async (tx) => {
    const [row] = await tx<Product[]>`select detail from products where id = ${id} and status <> 'uploading' for update`;
    if (!row?.detail) throw new Error("상세페이지를 먼저 만들어 주세요");
    await tx`update products set detail = ${tx.json(fn(row.detail))}, updated_at = now() where id = ${id}`;
  });
}

/** 테무 등록. 'uploading'으로 먼저 바꿔서 같은 상품이 동시에 두 번 올라가지 않게 한다. */
export async function uploadToTemu(sellerId: string, id: string): Promise<{ test: boolean }> {
  const claimed = await withSeller(sellerId, async (tx) => {
    const [p] = await tx<Product[]>`
      update products set status = 'uploading', temu_error = null, updated_at = now()
      where id = ${id} and status in ('generated', 'upload_failed') and detail is not null
      returning *`;
    const [conn] = await tx`select * from store_connections where seller_id = ${sellerId} and platform = 'temu'`;
    return p ? { p, conn } : null;
  });
  if (!claimed) throw new Error("상세페이지를 만든 상품만 올릴 수 있어요 (이미 올렸거나 올리는 중일 수 있어요)");
  const { p, conn } = claimed;
  const creds = conn && !conn.test_mode && conn.access_token_enc ? appCreds(decrypt(conn.access_token_enc)) : null;
  if (conn && !conn.test_mode && !creds) {
    await markFailed(sellerId, id, "테무 앱 키가 서버에 설정되지 않았어요");
    throw new Error("테무 앱 키가 서버에 설정되지 않았어요");
  }
  try {
    const d = p.detail!;
    const r = await uploadListing(creds, {
      externalGoodsId: p.id, goodsName: d.goodsName, goodsDesc: d.description, bulletPoints: d.bulletPoints,
      images: p.images.map(publicUrl), priceKrw: p.price_krw ?? 0, stock: p.stock,
      shipmentLimitDay: conn?.shipment_limit_day ?? 2, costTemplate: conn?.cost_template_id,
    });
    await withSeller(sellerId, (tx) => tx`
      update products set status = 'uploaded', temu_goods_id = ${r.goodsId}, updated_at = now() where id = ${id}`);
    return { test: r.test };
  } catch (e) {
    await markFailed(sellerId, id, (e as Error).message);
    throw e;
  }
}

const markFailed = (sellerId: string, id: string, msg: string) =>
  withSeller(sellerId, (tx) => tx`
    update products set status = 'upload_failed', temu_error = ${msg.slice(0, 500)}, updated_at = now() where id = ${id}`);

export const sellerPlan = async (sellerId: string) =>
  ((await sql`select case when plan_until < now() then 'free' else plan end as plan from sellers where id = ${sellerId}`)[0]?.plan ?? "free") as PlanId;
