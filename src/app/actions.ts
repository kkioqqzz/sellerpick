"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { assertVerified, checkSignupLimit, endSession, logIn, requireAdmin, requireSeller, signUp, startSession } from "@/lib/auth";
import { hasFeature } from "@/lib/plans";
import { adminGrantCredits, adminSetPlan } from "@/lib/admin";
import { addDeposit, saveAutomation, setTrusted } from "@/lib/automation";
import { customerSays, getCsSettings, saveCsSettings, sellerReply, shopBySlug } from "@/lib/cs";
import { withSeller } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { checkMarket } from "@/lib/markets";
import { cafe24Authorize } from "@/lib/markets-more";
import { FORMS, type KeyPlatform } from "@/lib/market-base";
import { cleanTimes } from "@/lib/schedule";
import { importOrders } from "@/lib/order-import";
import { connectMall, disconnectMall, placeMallOrders, releaseMallOrder, setMallOption, setMallOrderNo } from "@/lib/wholesale";
import type { Mall } from "@/lib/mall-base";
import { deleteAccount, requestPasswordReset, resetPassword, sendVerifyMail } from "@/lib/ops";
import { cancelRequest, confirmRequest, rejectRequest, requestBilling } from "@/lib/billing";
import { saveFee } from "@/lib/settlement";
import { attempt, int, str, userMessage } from "@/lib/form";
import { REF_COOKIE } from "@/lib/marketers";
import { withPayment } from "@/lib/payouts";
import { applyConcept, type Detail } from "@/lib/detail-page";
import { readDocText } from "@/lib/doc-text";
import { MAX_PHOTOS, isPhotoPath } from "@/lib/photos";
import { BLOCKS, FONTS, PALETTES, arrange, orderOf, setTextAt, type BlockId } from "@/lib/detail-design";
import { FIELDS, FORMATS, type Field, type SheetFormat } from "@/lib/order-sheet";
import { PasswordNeeded } from "@/lib/office-crypto";
import { CONNECT_TYPES, createSupplier, rotateLink, setShipFee, setSupplierMail, supplierByToken, type ConnectType } from "@/lib/suppliers";
import {
  applyTrackingFile, applyTrackingText, notifySupplier, cancelOrder, clearAlert, delayOrder, dropClaim, finishClaim, openClaim, runAutoOrder, createTestOrder, getSheetTemplate, linkOrderProduct, mailSheet, markManual, markPaid, pushTracking, resolveClaim,
  setSheetTemplate, submitTracking, syncOrders, templateFromFile,
} from "@/lib/orders";
import {
  changeDetail, createFromPhotos, createFromUrl, createManual, generateDetail, getProduct, makeShots, referenceDetail, reviseDetail, savePitch, updateProduct,
  uploadToTemu, type ProductFields,
} from "@/lib/products";

const lines = (f: FormData, k: string) => str(f, k).split("\n").map((s) => s.trim()).filter(Boolean);

const clientIp = async () => (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "unknown";

export async function signUpAction(f: FormData) {
  const code = str(f, "invite");
  await attempt(code ? `/signup?code=${encodeURIComponent(code)}` : "/signup", async () => {
    const email = str(f, "email"), pw = str(f, "password"), name = str(f, "name");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("이메일을 확인해 주세요");
    if (pw.length < 8) throw new Error("비밀번호는 8자 이상이에요");
    if (!name) throw new Error("상호나 이름을 적어 주세요");
    if (f.get("agreeTerms") !== "on" || f.get("agreePrivacy") !== "on") throw new Error("이용약관과 개인정보 수집에 동의해 주세요");
    await checkSignupLimit(await clientIp());
    const jar = await cookies();
    await startSession(await signUp(email, pw, name, str(f, "invite"), jar.get(REF_COOKIE)?.value));
    jar.delete(REF_COOKIE);
    return "/";
  });
}

export async function logInAction(f: FormData) {
  await attempt("/login", async () => {
    // shortcut: x-forwarded-for 는 앞단 프록시가 덮어쓴다고 가정함. 프록시 없이 직접 열면 IP 제한은 우회될 수 있음(이메일 제한은 그대로).
    const ip = await clientIp();
    const id = await logIn(str(f, "email"), str(f, "password"), ip);
    if (!id) throw new Error("이메일이나 비밀번호가 맞지 않아요");
    await startSession(id);
    return "/";
  });
}

export async function resendVerifyAction() {
  const s = await requireSeller();
  await attempt("/", async () => {
    await checkSignupLimit(`mail:${s.id}`); // 메일 폭탄 막기: 하루 10번
    await sendVerifyMail(s.id);
    return "/?verifySent=1";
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
    supplierCode: f.has("supplierCode") ? str(f, "supplierCode").slice(0, 60) : undefined,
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
    assertVerified(s);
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
    assertVerified(s);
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
    // 공급처를 정하면 기다리던 새 주문이 바로 발주서로 넘어간다.
    if (hasFeature(s.plan, "approvalOrder")) await runAutoOrder(s.id, s.plan);
    return `/products/${id}?saved=1`;
  });
}

export async function generateAction(id: string, f?: FormData) {
  const s = await requireSeller();
  await attempt(`/products/${id}`, async () => {
    assertVerified(s);
    if (f?.has("pitch")) await savePitch(s.id, id, str(f, "pitch").slice(0, 200));
    await generateDetail(s.id, s.plan, id);
    revalidatePath("/", "layout");
    return `/products/${id}?generated=1`;
  });
}

export async function reviseAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/products/${id}`, async () => {
    assertVerified(s);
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
    assertVerified(s);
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
 * 키로 붙이는 판매처 연결(칸은 market-base 의 FORMS). 비밀값은 바꿀 때만 넣으면 되고(비우면 저장된 값 유지), 암호화해서 저장한다.
 * 테스트 모드를 끄면 저장 전에 판매처에 한 번 물어봐서 키가 맞는지 확인한다.
 */
export async function saveMarketAction(platform: KeyPlatform, f: FormData) {
  const s = await requireSeller();
  await attempt(`/settings#${platform}`, async () => {
    if (!Object.hasOwn(FORMS, platform)) throw new Error("없는 판매처예요");
    const days = Math.max(1, Math.min(int(f, "shipmentLimitDay") ?? 2, 30));
    const testMode = f.get("testMode") === "on";
    const [old] = await withSeller(s.id, (tx) => tx`select creds_enc, last_sync_error from store_connections where platform = ${platform}`);
    const prev = old?.creds_enc ? JSON.parse(decrypt(old.creds_enc)) : {};
    // 카페24 토큰처럼 칸에 없는 저장값도 지킨다.
    const creds = { ...prev, ...Object.fromEntries(FORMS[platform].fields.map(({ name }) => [name, str(f, name) || prev[name] || ""])) };
    if (platform === "cafe24" && creds.mallId !== prev.mallId) delete creds.refreshToken;
    if (!testMode) await checkMarket(platform, creds);
    const consent = platform === "cafe24" && !testMode && (!creds.refreshToken || !!old?.last_sync_error); // 연결이 끊겼으면 동의부터 다시
    await withSeller(s.id, (tx) => tx`
      insert into store_connections (seller_id, platform, creds_enc, shipment_limit_day, test_mode)
      values (${s.id}, ${platform}, ${encrypt(JSON.stringify(creds))}, ${days}, ${testMode || consent})
      on conflict (seller_id, platform) do update set
        creds_enc = excluded.creds_enc, shipment_limit_day = excluded.shipment_limit_day, test_mode = excluded.test_mode,
        last_sync_error = null, updated_at = now()`);
    if (consent) {
      const state = crypto.randomUUID();
      (await cookies()).set("sp_cafe24", state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/cafe24", maxAge: 600 });
      return cafe24Authorize(creds.mallId, state);
    }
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

export async function supplierMailAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/suppliers/${id}`, async () => {
    const times = f.get("ownTimes") === "on" ? cleanTimes(f.getAll("time").map(String)) : null;
    await setSupplierMail(s.id, id, str(f, "emails"), times, str(f, "phone"));
    return `/suppliers/${id}?mailSaved=1#sheet`;
  });
}

export async function connectMallAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/suppliers/${id}#mall`, async () => {
    if (f.get("off")) { await disconnectMall(s.id, id); return `/suppliers/${id}?mallOff=1#mall`; }
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "127.0.0.1"; // 도매꾹이 로그인한 사람의 IP 를 요구한다
    const [mall, market] = str(f, "mall").split(":");
    await connectMall(s.id, id, mall as Mall, { apiKey: str(f, "apiKey"), id: str(f, "mallId"), pw: String(f.get("mallPw") ?? ""), market: market ?? "", ip });
    return `/suppliers/${id}?mallOn=1#mall`;
  });
}

export async function placeMallAction(id: string) {
  const s = await requireSeller();
  await attempt(`/suppliers/${id}#mall`, async () => {
    const r = await placeMallOrders(s.id, id);
    if (r.problems.length) throw new Error(`주문 ${r.placed}건을 넣었어요. ${r.problems.length}건은 못 넣었으니 아래 송장 대기에서 이유를 봐 주세요`);
    return `/suppliers/${id}?mallPlaced=1#mall`;
  });
}

/** 송장 대기 줄의 도매몰 칸: 주문번호 적기, 옵션 잇기, 안 들어간 주문 풀기. */
export async function mallOrderAction(id: string, poId: string, kind: "no" | "option" | "release", f: FormData) {
  const s = await requireSeller();
  await attempt(`/suppliers/${id}`, async () => {
    if (kind === "no") await setMallOrderNo(s.id, poId, str(f, "value"));
    else if (kind === "option") await setMallOption(s.id, poId, str(f, "value"));
    else await releaseMallOrder(s.id, poId);
    return `/suppliers/${id}?mallSaved=1`;
  });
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

export async function linkProductAction(orderId: string, f: FormData) {
  const s = await requireSeller();
  await attempt("/orders", async () => {
    const productId = str(f, "productId");
    if (!productId) throw new Error("이을 상품을 골라 주세요");
    await linkOrderProduct(s.id, orderId, productId);
    await runAutoOrder(s.id, s.plan); // 공급처가 정해졌으니 바로 발주서로
    return "/orders?linked=1";
  });
}

export async function delayOrderAction(orderId: string, f: FormData) {
  const s = await requireSeller();
  await attempt("/orders", async () => { await delayOrder(s.id, orderId, str(f, "day"), str(f, "reason")); return "/orders?delayed=1"; });
}

export async function openClaimAction(orderId: string, f: FormData) {
  const s = await requireSeller();
  await attempt("/orders", async () => { await openClaim(s.id, orderId, str(f, "kind"), str(f, "note")); return "/orders?claimed=1#claims"; });
}

export async function finishClaimAction(orderId: string, f: FormData) {
  const s = await requireSeller();
  await attempt("/orders", async () => { await finishClaim(s.id, orderId, int(f, "back") ?? 0); return "/orders?claimDone=1"; });
}

export async function dropClaimAction(orderId: string) {
  const s = await requireSeller();
  await attempt("/orders", async () => {
    await dropClaim(s.id, orderId);
    await runAutoOrder(s.id, s.plan); // 멈춰 둔 새 주문이면 바로 발주서로
    return "/orders?claimDropped=1";
  });
}

export async function saveFeeAction(market: string, month: string, f: FormData) {
  const s = await requireSeller();
  await attempt("/settlement", async () => { await saveFee(s.id, market, Number(str(f, "pct"))); return `/settlement?month=${encodeURIComponent(month)}&feeSaved=1`; });
}

export async function shipFeeAction(id: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/suppliers/${id}`, async () => { await setShipFee(s.id, id, int(f, "won") ?? 0); return `/suppliers/${id}?shipSaved=1`; });
}

// ── 요금제·크레딧 신청 ──

export async function planRequestAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/settings#plans", async () => {
    await requestBilling(s.id, { kind: "plan", plan: str(f, "plan"), months: int(f, "months") ?? 0 }, str(f, "depositor"));
    return "/settings?asked=1#billing";
  });
}

export async function creditRequestAction(f: FormData) {
  const s = await requireSeller();
  await attempt("/credits", async () => {
    await requestBilling(s.id, { kind: "credit", credits: int(f, "credits") ?? 0 }, str(f, "depositor"));
    return "/credits?asked=1";
  });
}

export async function cancelBillingAction(back: string) {
  const s = await requireSeller();
  await attempt(back, async () => { await cancelRequest(s.id); return back; });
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

const MAX_SHEET = 10 * 1024 * 1024;

async function sheetFile(f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) throw new Error("파일을 골라 주세요");
  if (file.size > MAX_SHEET) throw new Error("10MB보다 작은 파일만 올릴 수 있어요");
  return { buf: Buffer.from(await file.arrayBuffer()), name: file.name, password: str(f, "password") };
}

// 비밀번호 걸린 엑셀이면 돌아간 화면에 비밀번호 칸을 띄운다(pw=1).
const fileBack = (back: string) => (e: unknown) => (e instanceof PasswordNeeded ? `${back.split("#")[0]}${back.includes("?") ? "&" : "?"}pw=1` : back);

/** 송장 파일 결과를 한 줄로. 못 넣은 줄은 앞의 세 줄까지 이유와 함께 알려 준다. */
function trackingResult(r: Awaited<ReturnType<typeof applyTrackingFile>>, back: string) {
  if (!r.problems.length) return `${back}?filed=${r.done}`;
  const head = r.problems.slice(0, 3).map((p) => `${p.line}번째 줄 ${p.orderNo}: ${p.reason}`).join(" / ");
  const more = r.problems.length > 3 ? ` 외 ${r.problems.length - 3}줄` : "";
  throw new Error(`송장 ${r.done}건을 넣었어요. ${r.problems.length}줄은 못 넣었어요 → ${head}${more}`);
}

/** 기타 판매처 주문 엑셀 넣기. */
export async function importOrdersAction(f: FormData) {
  const s = await requireSeller();
  await attempt(fileBack("/orders"), async () => {
    const { buf, name, password } = await sheetFile(f);
    const r = await importOrders(s.id, s.plan, str(f, "mall").slice(0, 30), buf, name, password);
    if (r.problems.length) {
      const head = r.problems.slice(0, 3).map((p) => `${p.line}번째 줄 ${p.reason}`).join(" / ");
      throw new Error(`주문 ${r.added}건을 넣었어요. ${r.problems.length}줄은 못 넣었어요: ${head}${r.problems.length > 3 ? ` 외 ${r.problems.length - 3}줄` : ""}`);
    }
    return r.added ? `/orders?imported=${r.added}` : "/orders?importedSame=1";
  });
}

export async function mailSheetAction(supplierId: string, back: string) {
  const s = await requireSeller();
  await attempt(back, async () => `${back}${back.includes("?") ? "&" : "?"}mailed=${await mailSheet(s.id, supplierId)}`);
}

export async function notifySupplierAction(supplierId: string, back: string) {
  const s = await requireSeller();
  await attempt(back, async () => { await notifySupplier(s.id, s.plan, supplierId); return `${back}?notified=1`; });
}

/** 카톡·문자에서 복사한 송장 글 넣기. */
export async function trackingTextAction(back: string, f: FormData) {
  const s = await requireSeller();
  await attempt(back, async () => trackingResult(await applyTrackingText(s.id, str(f, "text").slice(0, 100_000)), back));
}

export async function supplierTrackingTextAction(token: string, f: FormData) {
  await attempt(`/s/${token}`, async () => {
    const sup = await supplierByToken(token);
    if (!sup) throw new Error("링크가 바뀌었거나 없는 링크예요");
    return trackingResult(await applyTrackingText(sup.seller_id, str(f, "text").slice(0, 100_000), sup.id), `/s/${token}`);
  });
}

export async function trackingFileAction(back: string, f: FormData) {
  const s = await requireSeller();
  await attempt(fileBack(back), async () => {
    const { buf, name, password } = await sheetFile(f);
    return trackingResult(await applyTrackingFile(s.id, buf, name, undefined, password), back);
  });
}

export async function supplierTrackingFileAction(token: string, f: FormData) {
  await attempt(fileBack(`/s/${token}`), async () => {
    const sup = await supplierByToken(token);
    if (!sup) throw new Error("링크가 바뀌었거나 없는 링크예요");
    const { buf, name, password } = await sheetFile(f);
    return trackingResult(await applyTrackingFile(sup.seller_id, buf, name, sup.id, password), `/s/${token}`);
  });
}

export async function sheetTemplateAction(supplierId: string, f: FormData) {
  const s = await requireSeller();
  await attempt(fileBack(`/suppliers/${supplierId}`), async () => {
    const { buf, name, password } = await sheetFile(f);
    await setSheetTemplate(s.id, supplierId, await templateFromFile(s.id, supplierId, buf, name, password));
    return `/suppliers/${supplierId}?template=1#sheet`;
  });
}

export async function sheetColumnsAction(supplierId: string, f: FormData) {
  const s = await requireSeller();
  await attempt(`/suppliers/${supplierId}`, async () => {
    if (f.get("reset")) { await setSheetTemplate(s.id, supplierId, null); return `/suppliers/${supplierId}?template=1#sheet`; }
    const heads = f.getAll("h").map(String), fields = f.getAll("f").map(String);
    const valid = new Set(Object.keys(FIELDS));
    const old = await getSheetTemplate(s.id, supplierId);
    const format = str(f, "format") as SheetFormat;
    await setSheetTemplate(s.id, supplierId, {
      ...old,
      columns: heads.map((h, i) => ({ h: h.slice(0, 60), f: valid.has(fields[i]) ? (fields[i] as Field) : null })),
      format: format in FORMATS ? format : "xlsx",
      sender: str(f, "sender").slice(0, 40) || undefined, senderPhone: str(f, "senderPhone").slice(0, 20) || undefined,
    });
    return `/suppliers/${supplierId}?template=1#sheet`;
  });
}

export async function clearAlertAction(poId: string) {
  const s = await requireSeller();
  await attempt("/orders", async () => { await clearAlert(s.id, poId); return "/orders"; });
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
      order_times: cleanTimes(f.getAll("time").map(String)), skip_holidays: f.get("skipHolidays") === "on",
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

export async function adminBillingAction(id: string, ok: boolean) {
  await requireAdmin();
  await attempt("/admin", async () => { await (ok ? confirmRequest(id) : rejectRequest(id)); return `/admin?${ok ? "confirmed" : "rejected"}=1`; });
}

export async function adminCreditsAction(sellerId: string, f: FormData) {
  await requireAdmin();
  await attempt("/admin", async () => {
    await withPayment(sellerId, "credit", int(f, "won"), () => adminGrantCredits(sellerId, Number(str(f, "amount")), str(f, "reason")));
    return "/admin?granted=1";
  });
}

export async function adminPlanAction(sellerId: string, f: FormData) {
  await requireAdmin();
  await attempt("/admin", async () => { await withPayment(sellerId, "plan", int(f, "won"), () => adminSetPlan(sellerId, str(f, "plan"), int(f, "months") ?? 1)); return "/admin?planned=1"; });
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
    if (f.get("enabled") === "on") assertVerified(s);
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
