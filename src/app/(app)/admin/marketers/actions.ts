"use server";

import { cookies } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { attempt, int, str } from "@/lib/form";
import { issueMarketer, reissueSetup, setMarketerActive, setMarketerDiscount, setSignupExcluded } from "@/lib/marketers";
import { closeMonth, markSettlementPaid, refundPayment } from "@/lib/payouts";

// 비밀번호 정하는 링크는 주소창·접속 기록에 남지 않게 10분짜리 쿠키로 다음 화면에만 보여 준다.
const showOnce = async (id: string, token: string) =>
  (await cookies()).set("sp_setup", `${id}.${token}`, { httpOnly: true, sameSite: "strict", path: `/admin/marketers/${id}`, maxAge: 600, secure: process.env.NODE_ENV === "production" });

export async function issueMarketerAction(f: FormData) {
  await requireAdmin();
  await attempt("/admin/marketers", async () => {
    const { id, setupToken } = await issueMarketer(str(f, "name"), str(f, "code"), int(f, "rate"), int(f, "discount") ?? undefined);
    await showOnce(id, setupToken);
    return `/admin/marketers/${id}?made=1`;
  });
}

export async function reissueSetupAction(id: string) {
  await requireAdmin();
  await attempt(`/admin/marketers/${id}`, async () => {
    await showOnce(id, await reissueSetup(id));
    return `/admin/marketers/${id}?reset=1`;
  });
}

export async function marketerDiscountAction(id: string, f: FormData) {
  await requireAdmin();
  await attempt(`/admin/marketers/${id}`, async () => {
    await setMarketerDiscount(id, int(f, "discount") ?? 0);
    return `/admin/marketers/${id}?discounted=1`;
  });
}

export async function marketerActiveAction(id: string, active: boolean) {
  await requireAdmin();
  await attempt(`/admin/marketers/${id}`, async () => {
    await setMarketerActive(id, active);
    return `/admin/marketers/${id}?${active ? "on" : "off"}=1`;
  });
}

export async function excludeSignupAction(id: string, sellerId: string, excluded: boolean) {
  await requireAdmin();
  await attempt(`/admin/marketers/${id}`, async () => {
    await setSignupExcluded(id, sellerId, excluded);
    return `/admin/marketers/${id}?changed=1`;
  });
}

export async function closeMonthAction(month: string) {
  await requireAdmin();
  await attempt(`/admin/marketers?m=${month}`, async () => {
    await closeMonth(month);
    return `/admin/marketers?m=${month}&closed=1`;
  });
}

export async function settlementPaidAction(marketerId: string, month: string) {
  await requireAdmin();
  await attempt(`/admin/marketers?m=${month}`, async () => {
    await markSettlementPaid(marketerId, month);
    return `/admin/marketers?m=${month}&paid=1`;
  });
}

export async function refundAction(paymentId: string, f: FormData) {
  await requireAdmin();
  await attempt("/admin/payments", async () => {
    await refundPayment(paymentId, int(f, "won") ?? 0);
    return "/admin/payments?refunded=1";
  });
}
