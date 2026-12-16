import { describe, expect, it, vi } from "vitest";
import sample from "./fixtures/yuja-detail.json";

// AI 응답을 흉내 낸다: 생성·고치기 흐름(검사 → 한 번 고치기 → 안 목록·메모)을 키 없이 확인한다.
const parse = vi.fn();
vi.mock("@anthropic-ai/sdk", () => {
  class Anthropic { beta = { messages: { parse } }; static BadRequestError = class extends Error {}; static AuthenticationError = class extends Error {}; }
  return { default: Anthropic };
});
vi.mock("@anthropic-ai/sdk/helpers/beta/zod", () => ({ betaZodOutputFormat: () => ({}) }));

const { generateDetailPage, reviseDetailPage } = await import("../src/lib/detail-page");
const { setTextAt } = await import("../src/lib/detail-design");

const ai = {
  ...sample.detail, concept: "퇴근길 위로형", myth: null, howtoImages: [], conflicts: [{ what: "용량", a: "설명: 1kg", b: "라벨 사진: 950g" }],
  photos: [{ index: 0, kind: "사용", shows: "유자차 한 잔", text: null, stamped: false }, { index: 1, kind: "기타", shows: "남의 가게 로고", text: null, stamped: true }],
  alts: [
    { name: "선물형", hook: sample.detail.hook, hero: { label: "겨울 선물", kicker: null, headline: "꿀유자청 선물", emphasis: null }, palette: "orange", font: "warm", order: ["inBox", "hero", "points"] },
    { name: "실속형", hook: sample.detail.hook, hero: { label: "1kg 넉넉히", kicker: null, headline: "꿀유자청 1kg", emphasis: "1kg" }, palette: "honey", font: "neat", order: ["hero", "spec"] },
  ],
};
const input = { title: sample.source.title, priceKrw: sample.source.price, pitch: "", text: sample.source.text, images: ["https://e.x/0.jpg", "https://e.x/1.jpg"] };

describe("상세페이지 생성 흐름", () => {
  it("근거 없는 말은 한 번 고치게 하고, 1·2·3안·어긋남·사진 메모를 붙인다", async () => {
    const bad = setTextAt(ai, "points.1.body", "면역력에 좋은 벌꿀");
    parse.mockResolvedValueOnce({ parsed_output: { ...bad, hero: { ...ai.hero, imageIndex: 1 } } }).mockResolvedValueOnce({ parsed_output: { ...ai, hero: { ...ai.hero, imageIndex: 1 } } });
    const d = await generateDetailPage(input);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(parse.mock.calls[1][0].messages[0].content.at(-1).text).toContain("면역력");
    expect(d.concepts!.map((c) => c.name)).toEqual(["퇴근길 위로형", "선물형", "실속형"]);
    expect(d.concepts![1].order).toEqual(["hero", "inBox", "points", "notice"]);
    expect(d.active).toBe(0);
    expect("alts" in d || "concept" in d).toBe(false);
    expect(d.hero.imageIndex).toBeNull(); // 로고 박힌 사진은 뺌
    expect(d.checkBeforeUpload.some((c) => c.startsWith("원본끼리 달라요: 용량"))).toBe(true);
    expect(d.checkBeforeUpload.some((c) => c.startsWith("워터마크"))).toBe(true);

    // 말로 고치기: 지금 안만 바뀌고 다른 안·메모는 새로
    parse.mockReset().mockResolvedValueOnce({ parsed_output: { ...ai, hero: { ...ai.hero, headline: "새 첫 줄" }, conflicts: [] } });
    const r = await reviseDetailPage(input, { ...d, active: 0 }, "첫 줄 바꿔 줘");
    const sent = JSON.parse(parse.mock.calls[0][0].messages[0].content.at(-1).text.match(/지금 상세페이지\(JSON\):\n(.*)\n\n고칠 것/)[1]);
    expect(sent.checkBeforeUpload.some((c: string) => c.startsWith("원본끼리"))).toBe(false); // 자동 메모는 빼고 보냄
    expect(r.concepts![0].hero.headline).toBe("새 첫 줄");
    expect(r.concepts!.slice(1)).toEqual(d.concepts!.slice(1));
    expect(r.checkBeforeUpload.some((c) => c.startsWith("원본끼리"))).toBe(false);
  });
});
