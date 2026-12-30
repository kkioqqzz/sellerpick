import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("@/lib/detail-page", async (importOriginal) => {
  const { detail } = (await import("./fixtures/yuja-detail.json")).default;
  return {
    ...(await importOriginal<object>()),
    generateDetailPage: vi.fn(async () => structuredClone(detail)),
    reviseDetailPage: vi.fn(async (_p: unknown, cur: object, ask: string) => ({ ...cur, hook: { structure: "내 답 먼저", why: ask } })),
  };
});

// 학스필드 호출과 결과 내려받기는 가짜로: 요청 → 상태 주소 → 결과 이미지.
vi.mock("@/lib/staging", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requestShot: vi.fn(async () => ({ status_url: "https://api.higgsfield.ai/requests/1/status" })),
  waitShot: vi.fn(async () => "https://cdn.example/shot.jpg"),
}));
vi.mock("@/lib/safe-fetch", async (importOriginal) => {
  const sharp = (await import("sharp")).default;
  const body = await sharp({ create: { width: 800, height: 1000, channels: 3, background: "#d9c7e6" } }).jpeg().toBuffer();
  return { ...(await importOriginal<object>()), safeFetch: vi.fn(async (url: string) => ({ url, body, type: "image/jpeg" })) };
});

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { balance } = await import("@/lib/credits");
const { MAX_REVISIONS, changeDetail, createFromPhotos, createManual, generateDetail, getProduct, listProducts, makeShots, reviseDetail, uploadToTemu } =
  await import("@/lib/products");
const { photoData } = await import("@/lib/photos");
const { arrange, orderOf, setTextAt } = await import("@/lib/detail-design");
const { generateDetailPage } = await import("@/lib/detail-page");

const fields = { title: "텀블러", priceKrw: 12900, costKrw: 7000, stock: 5, images: ["https://a/1.jpg", "https://a/2.jpg", "https://a/3.jpg"], sourceText: "" };

afterAll(() => sql.end());

describe("셀러 데이터 분리", () => {
  it("다른 셀러의 상품은 목록·조회·수정 어디서도 안 보인다", async () => {
    const a = await signUp("a@test.kr", "pw-aaaa", "A");
    const b = await signUp("b@test.kr", "pw-bbbb", "B");
    const pid = await createManual(a, fields);

    expect(await listProducts(a)).toHaveLength(1);
    expect(await listProducts(b)).toHaveLength(0);
    expect(await getProduct(b, pid)).toBeNull();
    const changed = await withSeller(b, (tx) => tx`update products set title = 'hacked' where id = ${pid}`);
    expect(changed.count).toBe(0);
    await expect(withSeller(b, (tx) => tx`insert into products (seller_id, title) values (${a}, 'x')`)).rejects.toThrow(/row-level security/);
  });

  it("셀러 설정 없이 쿼리하면 아무것도 못 본다(실패로 닫힘)", async () => {
    await expect(sql.begin(async (tx) => { await tx`set local role sellerpick_app`; return tx`select * from products`; }))
      .rejects.toThrow(/app.seller_id|uuid/); // 풀 연결에선 빈 값으로 남아 uuid 변환 오류가 난다. 어느 쪽이든 조회 실패
  });
});

describe("크레딧과 상세페이지", () => {
  it("만들다 서버가 꺼지면 크레딧을 한 번만 돌려주고, 멈춘 업로드를 푼다", async () => {
    const { releaseStuck } = await import("@/lib/ops");
    const { settle, spend } = await import("@/lib/credits");
    const s = await signUp("stuck@test.kr", "pw-cccc", "C"), pid = await createManual(s, fields);
    const now = () => withSeller(s, (tx) => balance(tx, s)), before = await now();
    const id = await withSeller(s, (tx) => spend(tx, s, 20, "상세페이지 생성", pid, true));
    await sql`update products set status = 'uploading', updated_at = now() where id = ${pid}`;
    await releaseStuck();
    expect([await now(), (await getProduct(s, pid))!.status]).toEqual([before - 20, "uploading"]); // 아직 하는 중일 수 있다
    await sql`update credit_ledger set created_at = now() - interval '31 minutes' where id = ${id}`;
    await sql`update products set updated_at = now() - interval '31 minutes' where id = ${pid}`;
    await releaseStuck();
    await releaseStuck();
    expect([await now(), (await getProduct(s, pid))!.status]).toEqual([before, "upload_failed"]);
    expect(await withSeller(s, (tx) => settle(tx, id))).toBe(false); // 늦게 끝나도 또 돌려주지 않는다
  });

  it("가입 선물 2개분 + 무료 첫 달 1개분, 실패하면 돌려주고, 모자라면 막는다", async () => {
    const s = await signUp("c@test.kr", "pw-cccc", "C");
    const pid = await createManual(s, fields);
    const bal = () => withSeller(s, (tx) => balance(tx, s));
    expect(await bal()).toBe(40);

    await generateDetail(s, "free", pid); // 이번 달 요금제 20이 먼저 들어오고 20을 쓴다
    expect(await bal()).toBe(40);
    expect((await getProduct(s, pid))!.status).toBe("generated");

    vi.mocked(generateDetailPage).mockRejectedValueOnce(new Error("api down"));
    await expect(generateDetail(s, "free", pid)).rejects.toThrow("api down");
    expect(await bal()).toBe(40);

    await generateDetail(s, "free", pid);
    await generateDetail(s, "free", pid);
    await expect(generateDetail(s, "free", pid)).rejects.toThrow(/크레딧이 부족/);
    expect(await bal()).toBe(0);
  });
});

describe("상세페이지 고치기", () => {
  it("말로 고치기는 크레딧을 안 쓰고 상품당 한도까지, 글자·섹션 고치기는 그 자리만 바꾼다", async () => {
    const s = await signUp("e@test.kr", "pw-eeee", "E");
    const pid = await createManual(s, { ...fields, pitch: "선물용" });
    await expect(reviseDetail(s, pid, "더 짧게")).rejects.toThrow(/더 고칠 수 없어요/); // 만들기 전
    await generateDetail(s, "free", pid);
    const bal = () => withSeller(s, (tx) => balance(tx, s));
    expect(await bal()).toBe(40);

    await reviseDetail(s, pid, "첫 줄을 선물하는 사람 입장으로");
    let p = (await getProduct(s, pid))!;
    expect(p.detail!.hook.why).toBe("첫 줄을 선물하는 사람 입장으로");
    expect(p.revisions).toBe(1);
    expect(p.pitch).toBe("선물용");
    expect(await bal()).toBe(40);

    await changeDetail(s, pid, (d) => setTextAt(d, "points.1.title", "꿀을 더했어요"));
    await changeDetail(s, pid, (d) => ({ ...d, order: arrange(orderOf(d), "faq", "hide") }));
    p = (await getProduct(s, pid))!;
    expect(p.detail!.points[1].title).toBe("꿀을 더했어요");
    expect(p.detail!.order).not.toContain("faq");

    await withSeller(s, (tx) => tx`update products set revisions = ${MAX_REVISIONS} where id = ${pid}`);
    await expect(reviseDetail(s, pid, "한 번 더")).rejects.toThrow(/상품당 20번/);
    expect((await getProduct(s, pid))!.revisions).toBe(MAX_REVISIONS);

    // 다시 만들면 고친 횟수도 새로 시작
    await generateDetail(s, "free", pid);
    expect((await getProduct(s, pid))!.revisions).toBe(0);
  });
});

describe("테무 등록", () => {
  it("연결 전에는 테스트 모드로 올리고, 같은 상품을 두 번 올리지 않는다", async () => {
    const s = await signUp("d@test.kr", "pw-dddd", "D");
    const pid = await createManual(s, fields);
    await expect(uploadToTemu(s, pid)).rejects.toThrow(/상세페이지를 만든 상품만/);
    await generateDetail(s, "free", pid);

    const results = await Promise.allSettled([uploadToTemu(s, pid), uploadToTemu(s, pid)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const p = (await getProduct(s, pid))!;
    expect(p.status).toBe("uploaded");
    expect(p.temu_goods_id).toMatch(/^TEST-/);
  });
});

describe("사진 몇 장 + 짧은 설명", () => {
  it("올린 사진은 우리 주소로 저장되고 남의 셀러는 못 지우며, 연출 컷은 만들어 자리에 걸고 크레딧을 쓴다", async () => {
    process.env.APP_URL = "https://app.sellerpick.test";
    const sharp = (await import("sharp")).default;
    const s = await signUp("photo@test.kr", "pw-photo", "P");
    const other = await signUp("other@test.kr", "pw-other", "O");
    const phone = await sharp({ create: { width: 1200, height: 1600, channels: 3, background: "#4b1d66" } }).jpeg().toBuffer();

    const pid = await createFromPhotos(s, { photos: [phone], note: "영동 캠벨포도 2kg\n당도 보장", title: "", priceKrw: 15900 });
    const p = (await getProduct(s, pid))!;
    expect(p.title).toBe("영동 캠벨포도 2kg");
    expect(p.images).toHaveLength(1);
    expect(p.images[0]).toMatch(/^\/api\/photo\/[0-9a-f-]{36}$/);
    expect((await photoData(p.images[0]))?.length).toBeGreaterThan(100);
    expect(await withSeller(other, (tx) => tx`select id from photos`)).toHaveLength(0);
    expect((await withSeller(other, (tx) => tx`delete from photos`)).count).toBe(0);
    await expect(createFromPhotos(s, { photos: [], note: "x", title: "", priceKrw: null })).rejects.toThrow("사진을 한 장");

    await generateDetail(s, "free", pid); // 예시 상세: 첫 화면 연출 컷 1장 계획
    const bal = () => withSeller(s, (tx) => balance(tx, s));
    const before = await bal();
    expect(await makeShots(s, "free", pid)).toEqual({ made: 1, failed: 0 });
    const after = (await getProduct(s, pid))!;
    expect(after.images).toHaveLength(2);
    expect(after.detail!.hero.imageIndex).toBe(1);
    expect(after.detail!.shots).toEqual([]);
    expect(await bal()).toBe(before - 4);
    await expect(makeShots(s, "free", pid)).rejects.toThrow("만들 연출 컷이 없어요");
  });
});

describe("초대 코드", () => {
  it("코드로 가입하면 친구에게 선물, 첫 상세페이지·유료 시작 때 초대한 사람에게 한 번씩 보상", async () => {
    const { myInviteCode, rewardInviter } = await import("@/lib/invites");
    const { adminSetPlan } = await import("@/lib/admin");
    const { INVITE, SIGNUP_BONUS_CREDITS } = await import("@/lib/plans");
    const bal = (id: string) => withSeller(id, (tx) => balance(tx, id));

    const a = await signUp("inv-a@test.kr", "pw-aaaa", "A");
    const code = await myInviteCode(a);
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
    expect(await myInviteCode(a)).toBe(code); // 다시 열어도 같은 코드

    await expect(signUp("inv-x@test.kr", "pw-xxxx", "X", "NOPE99")).rejects.toThrow(/초대 코드를 찾을 수 없어요/);
    const b = await signUp("inv-b@test.kr", "pw-bbbb", "B", ` ${code.toLowerCase()} `);
    expect(await bal(b)).toBe(SIGNUP_BONUS_CREDITS + INVITE.invitee);
    expect(await bal(a)).toBe(SIGNUP_BONUS_CREDITS);

    const pid = await createManual(b, fields);
    await generateDetail(b, "free", pid);
    await generateDetail(b, "free", pid); // 두 번째는 보상 없음
    expect(await bal(a)).toBe(SIGNUP_BONUS_CREDITS + INVITE.activated);

    await adminSetPlan(b, "standard");
    await adminSetPlan(b, "pro");
    expect(await bal(a)).toBe(SIGNUP_BONUS_CREDITS + INVITE.activated + INVITE.paid);

    // 코드 없이 가입한 사람은 보상 대상이 아니다
    await rewardInviter(a, "paid");
    expect(await bal(a)).toBe(SIGNUP_BONUS_CREDITS + INVITE.activated + INVITE.paid);
  });

  it("첫 상세페이지 보상은 한 달에 정해진 명수까지", async () => {
    const { myInviteCode, rewardInviter } = await import("@/lib/invites");
    const { INVITE, SIGNUP_BONUS_CREDITS } = await import("@/lib/plans");
    const a = await signUp("cap-a@test.kr", "pw-aaaa", "A");
    const code = await myInviteCode(a);
    for (let i = 0; i <= INVITE.monthlyCap; i++) {
      await rewardInviter(await signUp(`cap-${i}@test.kr`, "pw-xxxx", "F", code), "activated");
    }
    expect(await withSeller(a, (tx) => balance(tx, a))).toBe(SIGNUP_BONUS_CREDITS + INVITE.activated * INVITE.monthlyCap);
  });
});

describe("요금제 크레딧", () => {
  it("달마다 들어오고, 안 쓴 요금제 크레딧만 다음 달에 사라지며, 올리면 차이만 더 들어온다", async () => {
    const { monthlyTopUp, spend, grant } = await import("@/lib/credits");
    const s = await signUp("plan@test.kr", "pw-pppp", "P"); // 가입 선물 40
    const bal = () => withSeller(s, (tx) => balance(tx, s));
    const top = (plan: "free" | "standard" | "pro") => withSeller(s, (tx) => monthlyTopUp(tx, s, plan));
    const lastMonth = () => sql`update credit_ledger set created_at = created_at - interval '40 days' where seller_id = ${s}`;

    await top("standard");
    await top("standard"); // 같은 달에 두 번 불러도 한 번만
    expect(await bal()).toBe(240);
    await withSeller(s, (tx) => spend(tx, s, 50, "테스트"));

    await lastMonth();
    await top("standard"); // 남은 요금제 150은 사라지고 새로 200
    expect(await bal()).toBe(240);

    await top("pro"); // 달 중간에 올리면 차이 200만
    expect(await bal()).toBe(440);
    await top("standard"); // 내려도 이번 달 건 그대로
    expect(await bal()).toBe(440);

    // 요금제 크레딧보다 더 쓰면 선물·충전분에서 나간 것이라 다음 달에 없앨 게 없다
    await withSeller(s, (tx) => grant(tx, s, 100, "충전", undefined, "buy"));
    await withSeller(s, (tx) => spend(tx, s, 450, "테스트"));
    expect(await bal()).toBe(90);
    await lastMonth();
    await top("free");
    expect(await bal()).toBe(110);
  });
});
