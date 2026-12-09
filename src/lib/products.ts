import { sql, withSeller, type Tx } from "./db";
import { decrypt } from "./crypto";
import { grant, spend } from "./credits";
import { generateDetailPage, type DetailPage } from "./detail-page";
import { importFromUrl } from "./import-product";
import { CREDIT_COST, hasFeature, type PlanId } from "./plans";
import { appCreds, uploadListing } from "./temu";

export type Product = {
  id: string; supplier_id: string | null; title: string; source_url: string | null; price_krw: number | null; cost_krw: number | null;
  stock: number; images: string[]; source_text: string; detail: DetailPage | null;
  status: "draft" | "generated" | "uploading" | "uploaded" | "upload_failed";
  temu_goods_id: string | null; temu_error: string | null; created_at: Date;
};

export const listProducts = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx<Product[]>`select * from products order by created_at desc limit 200`);

export const getProduct = (sellerId: string, id: string) =>
  withSeller(sellerId, async (tx) => (await tx<Product[]>`select * from products where id = ${id}`)[0] ?? null);

export async function createFromUrl(sellerId: string, url: string): Promise<string> {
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
  supplierId?: string | null;
};

// 공급사 id 는 RLS 안에서 다시 조회해서, 다른 셀러의 공급사를 붙이지 못하게 한다.
const ownSupplier = (tx: Tx, id: string | null | undefined) => tx`(select id from suppliers where id = ${id ?? null}::uuid)`;

export async function createManual(sellerId: string, f: ProductFields): Promise<string> {
  return withSeller(sellerId, async (tx) => {
    const [p] = await tx`
      insert into products (seller_id, title, price_krw, cost_krw, stock, images, source_text, supplier_id)
      values (${sellerId}, ${f.title}, ${f.priceKrw}, ${f.costKrw}, ${f.stock}, ${tx.json(f.images)}, ${f.sourceText}, ${ownSupplier(tx, f.supplierId)})
      returning id`;
    return p.id;
  });
}

export async function updateProduct(sellerId: string, id: string, f: ProductFields, detail?: DetailPage | null) {
  await withSeller(sellerId, (tx) => tx`
    update products set title = ${f.title}, price_krw = ${f.priceKrw}, cost_krw = ${f.costKrw}, stock = ${f.stock},
      images = ${tx.json(f.images)}, source_text = ${f.sourceText}, supplier_id = ${ownSupplier(tx, f.supplierId)},
      detail = coalesce(${detail ? tx.json(detail) : null}::jsonb, detail), updated_at = now()
    where id = ${id} and status <> 'uploading'`);
}

/** 크레딧을 먼저 차감하고 생성한다. 생성이 실패하면 크레딧을 돌려준다. */
export async function generateDetail(sellerId: string, plan: PlanId, id: string) {
  if (!hasFeature(plan, "detailPage")) throw new Error("요금제에서 상세페이지 기능이 꺼져 있어요");
  const p = await withSeller(sellerId, async (tx) => {
    const [row] = await tx<Product[]>`select * from products where id = ${id} for update`;
    if (!row) throw new Error("상품을 찾을 수 없어요");
    await spend(tx, sellerId, CREDIT_COST.detailPage, "상세페이지 생성", id);
    return row;
  });
  try {
    const detail = await generateDetailPage({ title: p.title, priceKrw: p.price_krw, text: p.source_text, images: p.images });
    await withSeller(sellerId, (tx) => tx`
      update products set detail = ${tx.json(detail)},
        status = case when status in ('draft', 'upload_failed') then 'generated' else status end, updated_at = now()
      where id = ${id}`);
  } catch (e) {
    await withSeller(sellerId, (tx) => grant(tx, sellerId, CREDIT_COST.detailPage, "상세페이지 생성 실패 환불", id));
    throw e;
  }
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
      images: p.images, priceKrw: p.price_krw ?? 0, stock: p.stock,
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
  ((await sql`select plan from sellers where id = ${sellerId}`)[0]?.plan ?? "free") as PlanId;
