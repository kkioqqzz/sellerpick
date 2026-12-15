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
