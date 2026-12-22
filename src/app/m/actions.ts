"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { attempt, str } from "@/lib/form";
import { endMarketerSession, marketerLogIn, requireMarketer, saveBank, setMarketerPassword, startMarketerSession } from "@/lib/marketers";

export async function marketerLogInAction(f: FormData) {
  await attempt("/m/login", async () => {
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    const id = await marketerLogIn(str(f, "code"), str(f, "password"), ip);
    if (!id) throw new Error("추천 코드나 비밀번호가 맞지 않아요");
    await startMarketerSession(id);
    return "/m";
  });
}

export async function marketerStartAction(token: string, f: FormData) {
  await attempt(`/m/start/${encodeURIComponent(token)}`, async () => {
    await startMarketerSession(await setMarketerPassword(token, str(f, "password")));
    return "/m";
  });
}

export async function marketerLogOutAction() {
  await endMarketerSession();
  redirect("/m/login");
}

export async function saveBankAction(f: FormData) {
  const m = await requireMarketer();
  await attempt("/m/payouts", async () => {
    await saveBank(m.id, { bank: str(f, "bank").slice(0, 20), account: str(f, "account").slice(0, 25), holder: str(f, "holder").slice(0, 30) });
    return "/m/payouts?saved=1";
  });
}
