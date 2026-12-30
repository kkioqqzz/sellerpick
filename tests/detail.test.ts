import fs from "node:fs";
import { describe, expect, it } from "vitest";
import sample from "./fixtures/yuja-detail.json";
import { checkDetail, issueNotes } from "@/lib/detail-check";
import { BLOCK_IDS, FONTS, PALETTE_IDS, arrange, contrast, fontVars, onColor, paletteVars, setTextAt, shownBlocks, splitEmphasis } from "@/lib/detail-design";
import type { Detail } from "@/lib/detail-page";

const d = sample.detail as Detail;
const src = [sample.source.title, `${sample.source.price}원`, sample.source.text].join("\n");

describe("지어낸 말 검사", () => {
  it("원본에 있는 숫자·말만 쓴 예시는 걸리는 게 없다", () => {
    expect(checkDetail(d, src)).toEqual([]);
  });

  it("원본에 없는 숫자, 약속·인증, 과장을 찾고 셀러용 메모로 바꾼다", () => {
    const bad = setTextAt(setTextAt(d, "hero.sub", "판매 1위 정품 유자청 24시간 숙성"), "points.0.body", "완벽한 맛, 100% 환불");
    const found = checkDetail(bad, src).map((i) => `${i.path}:${i.text}`);
    expect(found).toEqual(expect.arrayContaining([
      "hero.sub:24", "hero.sub:1위", "hero.sub:정품", "points.0.body:100%", "points.0.body:환불", "points.0.body:완벽",
    ]));
    expect(issueNotes(checkDetail(bad, src))).toContain('근거 확인: "정품" (원본에 없는 약속·인증)');
  });

  it("셀러에게만 보이는 칸(확인할 것·검색어)은 검사하지 않는다", () => {
    expect(checkDetail({ ...d, checkBeforeUpload: ["KC 인증 확인"], searchKeywords: ["1위 유자청"] }, src)).toEqual([]);
  });
});

describe("글자 바로 고치기", () => {
  it("있는 글자 칸만 바꾸고 원본은 그대로 둔다", () => {
    const next = setTextAt(d, "faq.0.a", "새 답");
    expect(next.faq[0].a).toBe("새 답");
    expect(d.faq[0].a).not.toBe("새 답");
  });
  it.each(["__proto__.x", "hero.imageIndex", "points.9.title", "hero.nope", "palette.x", "hero..label"])("%s 는 막는다", (path) => {
    expect(() => setTextAt(d, path, "x")).toThrow("고칠 수 없는 자리");
  });
});

describe("섹션 순서", () => {
  it("숨긴 섹션은 건너뛰고 옮기며, 다시 보이면 원래 자리로 돌아간다", () => {
    const hidden = arrange(BLOCK_IDS, "scenes", "hide");
    expect(hidden).not.toContain("scenes");
    const shown = hidden.filter((b) => b !== "compare"); // 비교표는 내용이 없어 안 보임
    expect(arrange(hidden, "inBox", "up", shown).indexOf("inBox")).toBe(hidden.indexOf("highlight"));
    expect(arrange(hidden, "scenes", "show")).toEqual(BLOCK_IDS);
    expect(arrange(BLOCK_IDS, "hero", "up")).toEqual(BLOCK_IDS);
  });
  it("내용 없는 섹션과 설정 안 한 배송 안내는 안 보인다", () => {
    expect(shownBlocks(d, false)).not.toContain("compare");
    expect(shownBlocks(d, false)).not.toContain("notice");
    expect(shownBlocks(d, true).at(-1)).toBe("notice");
  });
});

describe("색조합", () => {
  it("모든 색조합에서 띠 위 글자, 바탕 위 강조 글자가 읽힌다", () => {
    for (const id of PALETTE_IDS) {
      const v = paletteVars(id);
      expect(contrast(v["--main"], v["--on-main"]), id).toBeGreaterThanOrEqual(3);
      expect(contrast(v["--bg"], v["--accent"]), id).toBeGreaterThanOrEqual(3);
      expect(contrast(v["--bg"], v["--ink"]), id).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--main"], v["--em-on-main"]), id).toBeGreaterThanOrEqual(3);
    }
    expect(onColor("#FFD74C")).toBe("#111111");
    expect(onColor("#1F3B70")).toBe("#FFFFFF");
  });
});

describe("제목 글꼴", () => {
  it("글꼴이 없던 예전 상세페이지는 기본 글꼴로 그린다", () => {
    expect(fontVars(undefined)["--head"]).toContain("Pretendard");
    expect(fontVars("round")["--head"]).toContain('"Jua"');
    expect(fontVars("round")["--head-w"]).toBe("400");
  });
  it("고를 수 있는 글꼴은 모두 앱에서 불러온다", () => {
    const layout = fs.readFileSync("src/app/layout.tsx", "utf8");
    for (const [id, f] of Object.entries(FONTS)) {
      if (id === "basic") continue;
      const pkg = f.family.replaceAll('"', "").toLowerCase().replaceAll(" ", "-");
      expect(layout, id).toContain(`@fontsource/${pkg}/${f.weight}.css`);
    }
  });
});

describe("제목 강조 낱말", () => {
  it("제목에 들어 있는 낱말 하나만 나누고, 없으면 그냥 둔다", () => {
    expect(splitEmphasis("당도 보장 캠벨포도", "당도 보장")).toEqual(["", "당도 보장", " 캠벨포도"]);
    expect(splitEmphasis("첫 알부터 달다,\n당도 보장 캠벨포도", "캠벨포도")).toEqual(["첫 알부터 달다,\n당도 보장 ", "캠벨포도", ""]);
    expect(splitEmphasis("당도 보장 캠벨포도", "샤인머스캣")).toBeNull();
    expect(splitEmphasis("당도 보장 캠벨포도", null)).toBeNull();
    expect(splitEmphasis("당도 보장 캠벨포도", " ")).toBeNull();
  });
});

describe("연출 컷", () => {
  it("모든 컷 종류가 틀 칸을 다 채우고, 사진에 글자를 넣지 않게 한다", async () => {
    const { SHOT_RECIPE_IDS, shotPrompt } = await import("../src/lib/staging");
    for (const recipe of SHOT_RECIPE_IDS) {
      const p = shotPrompt({ recipe, subject: "a cluster of dark purple grapes", props: "linen cloth" }, "lilac");
      for (const k of ["[SUBJECT]", "[COMPOSITION]", "[LIGHTING]", "[LENS & CAMERA]", "[MATERIALS & TEXTURE]", "[COLOR PALETTE]", "[STYLE REFERENCE]", "[QUALITY MARKERS]", "[AVOID]"]) expect(p).toContain(k);
      expect(p).toMatch(/any text, letters/);
      expect(p.endsWith("resolution: 2k")).toBe(true);
    }
  });
  it("키가 없으면 호출하지 않고 알려 준다", async () => {
    const { requestShot } = await import("../src/lib/staging");
    delete process.env.HIGGSFIELD_KEY_ID;
    await expect(requestShot({ recipe: "heroBright", subject: "x", props: "" }, "lilac", ["https://e.x/a.jpg"])).rejects.toThrow("Higgsfield 키");
  });
});

describe("사진 몇 장 + 짧은 설명", () => {
  it("사진에 찍힌 글자에 있는 숫자는 근거로 인정한다", async () => {
    const { sourceWithPhotos } = await import("../src/lib/detail-page");
    const label = { ...d, photos: [{ index: 0, kind: "라벨" as const, shows: "병 라벨", text: "고흥 유자청 750g", stamped: false }] };
    const big = setTextAt(label, "hero.sub", "유자청 750g");
    expect(checkDetail(big, src).map((i) => i.text)).toContain("750");
    expect(checkDetail(big, sourceWithPhotos(src, big)).map((i) => i.text)).not.toContain("750");
  });

  it("사진 읽은 것과 영어 촬영 지시(shots)는 검사하지 않는다", () => {
    const x = { ...d, shots: [{ ...d.shots[0], subject: "about 20 cm jar" }], photos: [{ index: 0, kind: "기타" as const, shows: "용량 500ml", text: "1위" }] };
    expect(checkDetail(x, src)).toEqual([]);
  });

  it("만든 연출 컷을 계획한 자리에 걸고 계획 목록에서 뺀다", async () => {
    const { placeShot } = await import("../src/lib/detail-page");
    const hero = placeShot(d, d.shots[0], 7);
    expect(hero.hero.imageIndex).toBe(7);
    expect(hero.shots).toEqual([]);
    const pt = { block: "points" as const, index: null, recipe: "cutMacro" as const, subject: "s", props: "p" };
    const placed = placeShot({ ...d, shots: [pt] }, pt, 9);
    expect(placed.points.map((p) => p.imageIndex)).toEqual([1, 9, 2]); // 사진 없는 POINT 먼저
    expect(placeShot({ ...d, shots: [{ ...pt, index: 0 }] }, { ...pt, index: 0 }, 9).points[0].imageIndex).toBe(9);
  });

  it("폰 사진은 방향을 바로잡고 메타데이터(위치 등)를 지운 JPEG로 저장한다", async () => {
    const sharp = (await import("sharp")).default;
    const { toJpeg } = await import("../src/lib/photos");
    const phone = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: "#6a2c8c" } })
      .withExif({ IFD0: { Copyright: "seller" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    expect((await sharp(phone).metadata()).exif).toBeDefined();
    const out = await toJpeg(phone);
    const m = await sharp(out).metadata();
    expect(m.format).toBe("jpeg");
    expect(m.exif).toBeUndefined();
    expect([m.width, m.height]).toEqual([667, 2000]); // 세로로 돌리고 긴 변 2000
    await expect(toJpeg(Buffer.from("not an image"))).rejects.toThrow("사진을 읽지 못했어요");
  });

  it("학스필드가 아닌 상태 주소에는 키를 보내지 않는다", async () => {
    const { waitShot } = await import("../src/lib/staging");
    await expect(waitShot("https://evil.example/requests/1/status")).rejects.toThrow("상태 주소");
  });
});

describe("업종별 표현 규칙", () => {
  const cream = "청화 시카티트리 젤크림 50ml\n피부 재생에 도움\n[전성분] 정제수, 티트리잎수, 병풀추출물, 글리세린";
  it("화장품은 원본에 있어도 의약품 표현(재생·치료)을 못 쓰게 한다", () => {
    const x = setTextAt(d, "hero.sub", "피부 재생 젤크림");
    const found = checkDetail(x, cream, "beauty").filter((i) => i.path === "hero.sub");
    expect(found).toEqual([expect.objectContaining({ text: "재생", ban: true })]);
    expect(issueNotes(found)[0]).toMatch(/^쓸 수 없는 표현: "재생"/);
    expect(checkDetail(x, cream, "general").map((i) => i.text)).not.toContain("재생"); // 업종 규칙은 그 업종에만
  });
  it("성분표에 있는 것을 '~ 없이'라고 쓰면 찾는다", () => {
    const x = setTextAt(d, "points.0.title", "정제수 없이 만든 젤크림");
    expect(checkDetail(x, cream, "beauty").map((i) => i.text)).toContain("정제수 없이");
    const ok = setTextAt(d, "points.0.title", "끈적임 없이 스며드는 젤");
    expect(checkDetail(ok, cream, "beauty").map((i) => i.text)).not.toContain("끈적임 없이");
  });
  it("식품의 건강 효과 말은 원본 근거가 있어야 하고, 질병 말은 늘 막는다", () => {
    const x = setTextAt(d, "points.1.body", "면역력에 좋은 유자, 감기 예방");
    const found = checkDetail(x, src, "processed").map((i) => `${i.text}:${!!i.ban}`);
    expect(found).toEqual(expect.arrayContaining(["면역력:false", "예방:true"]));
    expect(checkDetail(x, `${src}\n면역력`, "processed").map((i) => i.text)).not.toContain("면역력");
  });
});

describe("원본 사진·자료 다루기", () => {
  it("워터마크·글자 박힌 사진은 어느 섹션에서도 빼고 연출 컷 기준에서도 뺀다", async () => {
    const { dropStamped, cleanPhotoIndexes } = await import("../src/lib/detail-page");
    const photos = [0, 1, 2].map((index) => ({ index, kind: "기타" as const, shows: "", text: null, stamped: index === 1 }));
    const x = dropStamped({ ...d, photos, hero: { ...d.hero, imageIndex: 1 }, howtoImages: [1, 2] });
    expect(x.hero.imageIndex).toBeNull();
    expect(x.points.map((p) => p.imageIndex)).toEqual(d.points.map((p) => (p.imageIndex === 1 ? null : p.imageIndex)));
    expect(x.howtoImages).toEqual([null, 2]);
    expect(x.checkBeforeUpload.at(-1)).toMatch(/2번째/);
    expect(cleanPhotoIndexes({ photos }, 4)).toEqual([0, 2, 3]);
  });
  it("폰에서 첫 화면 큰 줄이 길면 알려 준다", async () => {
    const { phoneNotes } = await import("../src/lib/detail-page");
    expect(phoneNotes({ hero: { ...d.hero, headline: "퇴근길 언 손,\n유자 한 잔으로 녹여요" } })).toEqual([]);
    expect(phoneNotes({ hero: { ...d.hero, headline: "퇴근길에 꽁꽁 언 손을 유자 한 잔으로 녹여요" } })[0]).toMatch(/^폰에서/);
    expect(phoneNotes({ hero: { ...d.hero, headline: "가\n나\n다" } })).toHaveLength(1);
  });
  it("hwp(한글 5) 문서에서 문단 글자만 읽는다", async () => {
    const CFB = (await import("cfb")).default;
    const { deflateRawSync } = await import("node:zlib");
    const { readDocText } = await import("../src/lib/doc-text");
    const para = (t: string, extra = Buffer.alloc(0)) => {
      const body = Buffer.concat([extra, Buffer.from(t, "utf16le"), Buffer.from([13, 0])]);
      const h = Buffer.alloc(4); h.writeUInt32LE(67 | (body.length << 20));
      return Buffer.concat([h, body]);
    };
    const tableCtrl = Buffer.alloc(16); tableCtrl.writeUInt16LE(11); // 표 개체 자리(8칸)
    const head = Buffer.alloc(256); head.write("HWP Document File"); head.writeUInt32LE(1, 36);
    const doc = CFB.utils.cfb_new();
    CFB.utils.cfb_add(doc, "FileHeader", head);
    CFB.utils.cfb_add(doc, "BodyText/Section0", deflateRawSync(Buffer.concat([para("대형 20.3×7×4cm"), para("45도 물빠짐", tableCtrl)])));
    const hwp = Buffer.from(CFB.write(doc, { type: "buffer" }) as Uint8Array);
    expect(await readDocText("비누받침대.hwp", hwp)).toBe("대형 20.3×7×4cm\n45도 물빠짐");
    expect(await readDocText("a.txt", Buffer.from("﻿안녕 "))).toBe("안녕");
    await expect(readDocText("a.docx", Buffer.from("x"))).rejects.toThrow("hwp나 txt");
    await expect(readDocText("a.hwp", Buffer.from("x"))).rejects.toThrow("한글");
  });
});

describe("1·2·3안", () => {
  it("탭을 바꿔도 고친 글자는 그 안에 남고, 내용은 같이 쓴다", async () => {
    const { applyConcept, snapshot } = await import("../src/lib/detail-page");
    const two = { ...snapshot(d, "감성 장면형"), hero: { ...d.hero, headline: "겨울 저녁의 유자차" }, palette: "honey" as const, order: ["hero" as const, "points" as const, "notice" as const] };
    const base = { ...d, concepts: [snapshot(d, "문제 해결형"), two], active: 0 };
    const edited = setTextAt(base, "hero.headline", "고친 첫 줄");
    const on2 = applyConcept(edited, 1);
    expect([on2.hero.headline, on2.palette, on2.active, on2.order]).toEqual(["겨울 저녁의 유자차", "honey", 1, ["hero", "points", "notice"]]);
    expect(on2.points).toEqual(d.points);
    const back = applyConcept(on2, 0);
    expect([back.hero.headline, back.palette, back.order]).toEqual(["고친 첫 줄", d.palette, undefined]);
    expect(applyConcept(back, 9)).toBe(back);
  });
  it("레퍼런스 안은 끝에 붙고 바로 그 안을 보여 준다(4개까지)", async () => {
    const { addConcept, snapshot } = await import("../src/lib/detail-page");
    const ref = { ...snapshot(d, "브랜드 미니멀형"), colors: { bg: "#FFFFFF", main: "#9C8C6B", point: "#9C8C6B", ink: "#FFFFFF" }, en: [{ block: "hero" as const, index: null, text: "THE YUJA" }] };
    const x = addConcept(d, ref);
    expect([x.concepts!.length, x.active, x.colors?.main, x.en?.[0].text]).toEqual([2, 1, "#9C8C6B", "THE YUJA"]);
    expect(x.concepts![0].name).toBe("1안");
    let y = x;
    for (let i = 0; i < 4; i++) y = addConcept(y, ref);
    expect(y.concepts!.length).toBe(4);
    // 레퍼런스 글자색이 바탕에서 안 읽히면 읽히는 색으로
    expect(contrast(paletteVars("plain", ref.colors)["--ink"], "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });
  it("AI가 준 섹션 순서를 다듬는다", async () => {
    const { cleanOrder } = await import("../src/lib/detail-page");
    expect(cleanOrder(["points", "hero", "nope", "points", "faq"])).toEqual(["hero", "points", "faq", "notice"]);
    expect(cleanOrder(undefined)).toBeUndefined();
  });
});

describe("오해 바로잡기·즐기는 법 사진", () => {
  it("오해 카드는 내용이 있을 때만 보이고, 즐기는 법 컷은 단계 자리에 걸린다", async () => {
    const { placeShot } = await import("../src/lib/detail-page");
    expect(shownBlocks(d, false)).not.toContain("myth");
    expect(shownBlocks({ ...d, myth: { q: "유자청은 다 같다고요?", wrong: "설탕만 넣으면 끝", right: "꿀을 더해 담갔어요" } }, false)).toContain("myth");
    const s = { block: "howto" as const, index: 1, recipe: "table" as const, subject: "s", props: "p" };
    expect(placeShot({ ...d, shots: [s] }, s, 8).howtoImages).toEqual(d.howto.map((_, j) => (j === 1 ? 8 : null)));
  });
});
