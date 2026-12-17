"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { endSession, logIn, requireAdmin, requireSeller, signUp, startSession } from "@/lib/auth";
import { adminGrantCredits, adminSetPlan } from "@/lib/admin";
import { addDeposit, saveAutomation, setTrusted } from "@/lib/automation";
import { customerSays, getCsSettings, saveCsSettings, sellerReply, shopBySlug } from "@/lib/cs";
import { withSeller } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { checkMarket } from "@/lib/markets";
import { deleteAccount, requestPasswordReset, resetPassword } from "@/lib/ops";
import { applyConcept, type Detail } from "@/lib/detail-page";
import { readDocText } from "@/lib/doc-text";
import { MAX_PHOTOS, isPhotoPath } from "@/lib/photos";
import { BLOCKS, FONTS, PALETTES, arrange, orderOf, setTextAt, type BlockId } from "@/lib/detail-design";
import { CONNECT_TYPES, createSupplier, rotateLink, supplierByToken, type ConnectType } from "@/lib/suppliers";
import {
  approveOrders, cancelOrder, createTestOrder, linkOrderProduct, markManual, markPaid, pushTracking, resolveClaim, submitTracking, syncOrders,
} from "@/lib/orders";
import {
  changeDetail, createFromPhotos, createFromUrl, createManual, generateDetail, getProduct, makeShots, referenceDetail, reviseDetail, savePitch, updateProduct,
  uploadToTemu, type ProductFields,
} from "@/lib/products";

// 한국어로 쓴 오류(우리가 셀러에게 보여 주려고 만든 것)만 그대로 보여 주고, 나머지는 기록만 한다.
function userMessage(e: unknown) {
  const msg = e instanceof Error ? e.message : "";
  if (/[가-힣]/.test(msg)) return msg;
  console.error(e);
  return "문제가 생겼어요. 잠시 후 다시 해 주세요.";
}

async function attempt(failTo: string, fn: () => Promise<string>) {
  let to: string;
  try {
    to = await fn();
  } catch (e) {
    redirect(`${failTo}${failTo.includes("?") ? "&" : "?"}error=${encodeURIComponent(userMessage(e))}`);
  }
  redirect(to);
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const int = (f: FormData, k: string) => {
  const v = str(f, k).replace(/[^\d]/g, "");
  return v ? Math.min(Number(v), 1_000_000_000) : null;
};
const lines = (f: FormData, k: string) => str(f, k).split("\n").map((s) => s.trim()).filter(Boolean);

export async function signUpAction(f: FormData) {
  const code = str(f, "invite");
  await attempt(code ? `/signup?code=${encodeURIComponent(code)}` : "/signup", async () => {
    const email = str(f, "email"), pw = str(f, "password"), name = str(f, "name");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("이메일을 확인해 주세요");
    if (pw.length < 8) throw new Error("비밀번호는 8자 이상이에요");
    if (!name) throw new Error("상호나 이름을 적어 주세요");
    await startSession(await signUp(email, pw, name, str(f, "invite")));
    return "/";
  });
}

export async function logInAction(f: FormData) {
  await attempt("/login", async () => {
    // shortcut: x-forwarded-for 는 앞단 프록시가 덮어쓴다고 가정함. 프록시 없이 직접 열면 IP 제한은 우회될 수 있음(이메일 제한은 그대로).
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    const id = await logIn(str(f, "email"), str(f, "password"), ip);
    if (!id) throw new Error("이메일이나 비밀번호가 맞지 않아요");
    await startSession(id);
    return "/";
  });
}

export async function forgotAction(f: FormData) {
  await attempt("/forgot", async () => {
    const email = str(f, "email");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("이메일을 확인해 주세요");
    await requestPasswordReset(email);
    return "/forgot?sent=1";
  });
}

export async function resetAction(token: string, f: FormData) {
  await attempt(`/reset?token=${encodeURIComponent(token)}`, async () => {
    await startSession(await resetPassword(token, str(f, "password")));
    return "/";
  });
}

/** 탈퇴. 비밀번호를 다시 받고, "탈퇴" 글자를 직접 쳐야 지운다. */
export async function deleteAccountAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/settings", async () => {
    if (str(f, "confirm") !== "탈퇴") throw new Error("확인 칸에 '탈퇴'라고 적어 주세요");
    await deleteAccount(s.id, str(f, "password"));
    (await cookies()).delete("sp_session");
    return "/login?deleted=1";
  });
}

export async function logOutAction() {
  await endSession();
  redirect("/login");
}

export async function importAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/products", async () => `/products/${await createFromUrl(s.id, str(f, "url"))}?imported=1`);
}

function productFields(f: FormData): ProductFields {
  const title = str(f, "title");
  if (!title) throw new Error("상품명을 적어 주세요");
  const images = lines(f, "images").filter((u) => /^https?:\/\//.test(u) || isPhotoPath(u)).slice(0, 20);
  return {
    title, priceKrw: int(f, "price"), costKrw: int(f, "cost"), stock: int(f, "stock") ?? 0, images,
    sourceText: str(f, "sourceText").slice(0, 5000), pitch: str(f, "pitch").slice(0, 200), supplierId: str(f, "supplierId") || null,
  };
}

export async function createManualAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/products/new", async () => `/products/${await createManual(s.id, productFields(f))}`);
}

/** 사진 몇 장 + 짧은 설명 → 상품을 만들고 바로 상세페이지까지. 생성이 실패해도 상품은 남는다. */
export async function createFromPhotosAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/products/new", async () => {
    const files = f.getAll("photos").filter((x): x is File => x instanceof File && x.size > 0);
    if (!files.length) throw new Error("사진을 한 장 이상 올려 주세요");
    if (files.length > MAX_PHOTOS) throw new Error(`사진은 ${MAX_PHOTOS}장까지 올릴 수 있어요`);
    // 공급사가 준 문구 파일(hwp·txt)이 있으면 설명 뒤에 붙인다
    const doc = f.get("doc");
    const docText = doc instanceof File && doc.size ? await readDocText(doc.name, Buffer.from(await doc.arrayBuffer())) : "";
    const note = [str(f, "note"), docText].filter(Boolean).join("\n\n").slice(0, 8000);
    if (!note) throw new Error("어떤 상품인지 짧게 적거나 문구 파일을 올려 주세요");
    const id = await createFromPhotos(s.id, {
      photos: await Promise.all(files.map(async (x) => Buffer.from(await x.arrayBuffer()))),
      note, title: str(f, "title").slice(0, 300), priceKrw: int(f, "price"),
    });
    revalidatePath("/", "layout");
    try {
      await generateDetail(s.id, s.plan, id);
    } catch (e) {
      return `/products/${id}?error=${encodeURIComponent(userMessage(e))}`;
    }
    return `/products/${id}?generated=1`;
  });
}

export async function shotsAction(id: string) {
  const s = await requireSeller();
  await attempt(`/products/${id}`, async () => {
    const r = await makeShots(s.id, s.plan, id);
    revalidatePath("/", "layout");
    return `/products/${id}?shots=${r.made}${r.failed ? `&shotsFailed=${r.failed}` : ""}`;
  });
}

export async function saveProductAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/products/${id}`, async () => {
    const p = await getProduct(s.id, id);
    if (!p) throw new Error("상품을 찾을 수 없어요");
    let detail: Detail | null = null;
    if (p.detail && f.has("goodsName")) {
      detail = {
        ...p.detail,
        goodsName: str(f, "goodsName").slice(0, 500),
        bulletPoints: lines(f, "bulletPoints").slice(0, 5), description: str(f, "description").slice(0, 2000),
      };
    }
    await updateProduct(s.id, id, productFields(f), detail);
    return `/products/${id}?saved=1`;
  });
}

export async function generateAction(id: string, f?: FormData) {
  const s = await requireSeller();
  await attempt(`/products/${id}`, async () => {
    if (f?.has("pitch")) await savePitch(s.id, id, str(f, "pitch").slice(0, 200));
    await generateDetail(s.id, s.plan, id);
    revalidatePath("/", "layout");
    return `/products/${id}?generated=1`;
  });
}

export async function reviseAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/products/${id}`, async () => {
    const ask = str(f, "instruction").slice(0, 500);
    if (!ask) throw new Error("어떻게 고칠지 한 줄 적어 주세요");
    await reviseDetail(s.id, id, ask);
    return `/products/${id}?revised=1`;
  });
}

/** 이동 없이 그 자리에서 다시 그린다(스크롤 유지). 실패하면 오류를 들고 같은 화면으로. */
async function inPlace(path: string, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    redirect(`${path}?error=${encodeURIComponent(userMessage(e))}`);
  }
  revalidatePath(path);
}

export async function paletteAction(id: string, palette: string) {
  const s = await requireSeller();
  await inPlace(`/products/${id}`, async () => {
    if (!Object.hasOwn(PALETTES, palette)) throw new Error("없는 색조합이에요");
    await changeDetail(s.id, id, (d) => ({ ...d, palette: palette as Detail["palette"], colors: null })); // 레퍼런스 색은 풀고 고른 색조합으로
  });
}

export async function fontAction(id: string, font: string) {
  const s = await requireSeller();
  await inPlace(`/products/${id}`, async () => {
    if (!Object.hasOwn(FONTS, font)) throw new Error("없는 글꼴이에요");
    await changeDetail(s.id, id, (d) => ({ ...d, font: font as Detail["font"] }));
  });
}

/** 1·2·3안 탭 바꾸기 (AI 없이, 크레딧 없음). */
export async function conceptAction(id: string, i: number) {
  const s = await requireSeller();
  await inPlace(`/products/${id}`, async () => {
    await changeDetail(s.id, id, (d) => applyConcept(d, i));
  });
}

/** 레퍼런스 사진 한 장 → 그 느낌의 안을 하나 더 만든다. */
export async function referenceAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/products/${id}`, async () => {
    const file = f.get("reference");
    if (!(file instanceof File) || !file.size) throw new Error("레퍼런스 사진을 한 장 골라 주세요");
    await referenceDetail(s.id, id, Buffer.from(await file.arrayBuffer()));
    return `/products/${id}?referenced=1`;
  });
}

export async function blockAction(id: string, block: string, op: "up" | "down" | "hide" | "show", shown: BlockId[]) {
  const s = await requireSeller();
  await inPlace(`/products/${id}`, async () => {
    if (!Object.hasOwn(BLOCKS, block)) throw new Error("없는 섹션이에요");
    const seen = shown.filter((b) => Object.hasOwn(BLOCKS, b));
    await changeDetail(s.id, id, (d) => ({ ...d, order: arrange(orderOf(d), block as BlockId, op, seen) }));
  });
}

const EDITABLE = /^(?:hero|forWhom|myth|points|scenes|highlight|compare|inBox|howto|spec|faq)\./;

/** 미리보기에서 글자를 눌러 고친 것을 저장한다 (화면에서 바로 부름, 실패하면 이유를 돌려줌). */
export async function editTextAction(id: string, path: string, value: string): Promise<string | null> {
  const s = await requireSeller();
  try {
    if (!EDITABLE.test(path)) throw new Error("고칠 수 없는 자리예요");
    const text = value.replace(/\n{2,}/g, "\n").trim().slice(0, 300);
    if (!text) throw new Error("비워 둘 수는 없어요. 섹션을 숨기려면 숨기기를 눌러 주세요");
    await changeDetail(s.id, id, (d) => setTextAt(d, path, text));
    revalidatePath(`/products/${id}`);
    return null;
  } catch (e) {
    return userMessage(e);
  }
}

export async function uploadAction(id: string) {
  const s = await requireSeller();
  await attempt(`/products/${id}`, async () => {
    const r = await uploadToTemu(s.id, id);
    return `/products/${id}?${r.test ? "uploadedTest" : "uploaded"}=1`;
  });
}

export async function saveTemuAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/settings", async () => {
    const token = str(f, "accessToken");
    const days = Math.max(1, Math.min(int(f, "shipmentLimitDay") ?? 2, 30));
    const testMode = f.get("testMode") === "on";
    if (!testMode && !token) {
      const [existing] = await withSeller(s.id, (tx) => tx`select access_token_enc from store_connections where seller_id = ${s.id} and platform = 'temu'`);
      if (!existing?.access_token_enc) throw new Error("실제로 올리려면 테무 액세스 토큰을 넣어 주세요");
    }
    await withSeller(s.id, (tx) => tx`
      insert into store_connections (seller_id, platform, access_token_enc, cost_template_id, shipment_limit_day, test_mode)
      values (${s.id}, 'temu', ${token ? encrypt(token) : null}, ${str(f, "costTemplate") || null}, ${days}, ${testMode})
      on conflict (seller_id, platform) do update set
        access_token_enc = coalesce(excluded.access_token_enc, store_connections.access_token_enc),
        cost_template_id = excluded.cost_template_id, shipment_limit_day = excluded.shipment_limit_day,
        test_mode = excluded.test_mode, updated_at = now()`);
    return "/settings?saved=1";
  });
}

/**
 * 쿠팡·스마트스토어 연결. 비밀값은 바꿀 때만 넣으면 되고(비우면 저장된 값 유지), 암호화해서 저장한다.
 * 테스트 모드를 끄면 저장 전에 판매처에 한 번 물어봐서 키가 맞는지 확인한다.
 */
export async function saveMarketAction(platform: "coupang" | "naver", f: FormData) {
  const s = await requireSeller();
  await attempt(`/settings#${platform}`, async () => {
    if (platform !== "coupang" && platform !== "naver") throw new Error("없는 판매처예요");
    const days = Math.max(1, Math.min(int(f, "shipmentLimitDay") ?? 2, 30));
    const testMode = f.get("testMode") === "on";
    const [old] = await withSeller(s.id, (tx) => tx`select creds_enc from store_connections where platform = ${platform}`);
    const prev = old?.creds_enc ? JSON.parse(decrypt(old.creds_enc)) : {};
    const keys = platform === "coupang" ? ["vendorId", "accessKey", "secretKey"] : ["clientId", "clientSecret"];
    const creds = Object.fromEntries(keys.map((k) => [k, str(f, k) || prev[k] || ""]));
    if (!testMode) {
      if (keys.some((k) => !creds[k])) throw new Error("실제로 연결하려면 칸을 모두 채워 주세요");
      await checkMarket(platform, creds);
    }
    await withSeller(s.id, (tx) => tx`
      insert into store_connections (seller_id, platform, creds_enc, shipment_limit_day, test_mode)
      values (${s.id}, ${platform}, ${encrypt(JSON.stringify(creds))}, ${days}, ${testMode})
      on conflict (seller_id, platform) do update set
        creds_enc = excluded.creds_enc, shipment_limit_day = excluded.shipment_limit_day, test_mode = excluded.test_mode,
        last_sync_error = null, updated_at = now()`);
    return `/settings?saved=1#${platform}`;
  });
}

// ── 2단계: 공급사·주문 ──

export async function createSupplierAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/suppliers", async () => {
    const name = str(f, "name");
    if (!name) throw new Error("공급사 이름을 적어 주세요");
    const type = str(f, "connectType") as ConnectType;
    if (!(type in CONNECT_TYPES)) throw new Error("연결 방식을 골라 주세요");
    const email = str(f, "email") || null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("이메일을 확인해 주세요");
    return `/suppliers/${await createSupplier(s.id, { name, connectType: type, email, memo: str(f, "memo") })}?created=1`;
  });
}

export async function rotateLinkAction(id: string) {
  const s = await requireSeller();
  await attempt(`/suppliers/${id}`, async () => { await rotateLink(s.id, id); return `/suppliers/${id}?rotated=1`; });
}

export async function markPaidAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/suppliers/${id}`, async () => {
    const amount = await markPaid(s.id, id, str(f, "memo"));
    return `/suppliers/${id}?paid=${amount}`;
  });
}

export async function syncOrdersAction() {
  const s = await requireSeller();
  await attempt("/orders", async () => `/orders?synced=${await syncOrders(s.id, s.plan)}`);
}

export async function createTestOrderAction() {
  const s = await requireSeller();
  await attempt("/orders", async () => { await createTestOrder(s.id, s.plan); return "/orders?testOrder=1"; });
}

export async function approveOrdersAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/orders", async () => {
    const ids = f.getAll("orderId").map(String);
    if (!ids.length) throw new Error("발주할 주문을 골라 주세요");
    const r = await approveOrders(s.id, s.plan, ids);
    if (r.skipped.length) throw new Error(`${r.sent}건 발주했어요. 공급사가 안 정해진 상품은 건너뛰었어요: ${r.skipped.join(", ")}`);
    return `/orders?approved=${r.sent}`;
  });
}

export async function linkProductAction(orderId: string, f: FormData) {
  const s = await requireSeller();
  await attempt("/orders", async () => {
    const productId = str(f, "productId");
    if (!productId) throw new Error("이을 상품을 골라 주세요");
    await linkOrderProduct(s.id, orderId, productId);
    return "/orders?linked=1";
  });
}

export async function markManualAction(orderId: string) {
  const s = await requireSeller();
  await attempt("/orders", async () => { await markManual(s.id, orderId); return "/orders"; });
}

export async function sellerTrackingAction(poId: string, back: string, f: FormData) {
  const s = await requireSeller();
  await attempt(back, async () => {
    await submitTracking(s.id, poId, str(f, "carrier"), str(f, "tracking"));
    return `${back}${back.includes("?") ? "&" : "?"}tracked=1`;
  });
}

export async function retryPushAction(poId: string) {
  const s = await requireSeller();
  await attempt("/orders", async () => { await pushTracking(s.id, poId); return "/orders?pushed=1"; });
}

/** 공급사 전용 링크에서 송장 입력. 셀러 로그인 없이 토큰으로만 동작한다. */
export async function supplierTrackingAction(token: string, poId: string, f: FormData) {
  await attempt(`/s/${token}`, async () => {
    const sup = await supplierByToken(token);
    if (!sup) throw new Error("링크가 바뀌었거나 없는 링크예요");
    await submitTracking(sup.seller_id, poId, str(f, "carrier"), str(f, "tracking"), sup.id);
    return `/s/${token}?tracked=1`;
  });
}

export async function cancelOrderAction(orderId: string) {
  const s = await requireSeller();
  await attempt("/orders", async () => { await cancelOrder(s.id, orderId, "셀러가 취소함"); return "/orders?canceled=1"; });
}

// ── 3단계: 자동화 ──

export async function saveAutomationAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/automation", async () => {
    await saveAutomation(s.id, s.plan, {
      auto_order: f.get("autoOrder") === "on", auto_pay: f.get("autoPay") === "on",
      pay_per_order_limit_krw: int(f, "perOrder") ?? 100000, pay_daily_limit_krw: int(f, "daily") ?? 500000,
    });
    return "/automation?autoSaved=1";
  });
}

export async function setTrustedAction(supplierId: string, trusted: boolean) {
  const s = await requireSeller();
  await attempt(`/suppliers/${supplierId}`, async () => { await setTrusted(s.id, supplierId, trusted); return `/suppliers/${supplierId}?trusted=1`; });
}

export async function addDepositAction(supplierId: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/suppliers/${supplierId}`, async () => {
    await addDeposit(s.id, supplierId, int(f, "amount") ?? 0, str(f, "memo"));
    return `/suppliers/${supplierId}?deposited=1`;
  });
}

export async function resolveClaimAction(supplierId: string, claimId: string, mode: "refunded" | "deposit") {
  const s = await requireSeller();
  await attempt(`/suppliers/${supplierId}`, async () => { await resolveClaim(s.id, claimId, mode); return `/suppliers/${supplierId}?resolved=1`; });
}

// ── 운영자 ──

export async function adminCreditsAction(sellerId: string, f: FormData) {
  await requireAdmin();
  await attempt("/admin", async () => {
    await adminGrantCredits(sellerId, Number(str(f, "amount")), str(f, "reason"));
    return "/admin?granted=1";
  });
}

export async function adminPlanAction(sellerId: string, f: FormData) {
  await requireAdmin();
  await attempt("/admin", async () => { await adminSetPlan(sellerId, str(f, "plan"), int(f, "months") ?? 1); return "/admin?planned=1"; });
}

// ── AI 상담 ──

export async function saveCsAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/cs/setup", async () => {
    await saveCsSettings(s.id, {
      enabled: (await getCsSettings(s.id)).enabled, store_name: str(f, "storeName").slice(0, 100),
      shipping_info: str(f, "shipping").slice(0, 2000), return_policy: str(f, "returns").slice(0, 2000),
      hours: str(f, "hours").slice(0, 200), extra_faq: str(f, "faq").slice(0, 4000),
    });
    return "/cs/setup?saved=1";
  });
}

export async function toggleCsAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/cs", async () => {
    await saveCsSettings(s.id, { ...(await getCsSettings(s.id)), enabled: f.get("enabled") === "on" });
    return "/cs";
  });
}

export async function sellerReplyAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/cs/${id}`, async () => {
    await sellerReply(s.id, id, str(f, "body"), f.get("close") === "1");
    return f.get("close") === "1" ? "/cs?closed=1" : `/cs/${id}`;
  });
}

/** 고객 상담 화면(로그인 없음). 방문자는 쿠키의 무작위 토큰으로만 자기 대화를 본다. */
export async function customerSayAction(slug: string, f: FormData) {
  await attempt(`/c/${slug}`, async () => {
    const shop = await shopBySlug(slug);
    if (!shop) throw new Error("지금은 상담을 받지 않아요");
    const jar = await cookies();
    const name = `sp_cs_${slug}`;
    const token = await customerSays(shop.seller_id, jar.get(name)?.value, str(f, "body"));
    if (token) jar.set(name, token, {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: `/c/${slug}`, maxAge: 60 * 60 * 24 * 30,
    });
    return `/c/${slug}`;
  });
}
