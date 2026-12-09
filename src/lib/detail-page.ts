import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

// 테무 상품 등록 한도(상품명 500자, 설명 2000자, 핵심 포인트 5개×200자)에 맞춘 상세페이지 구조.
export const DetailPage = z.object({
  goodsName: z.string().describe("테무 상품명. 검색어를 앞에, 과장·특수문자 없이 60자 안팎"),
  headline: z.string().describe("상세페이지 맨 위 한 줄 카피"),
  bulletPoints: z.array(z.string()).describe("구매 이유가 되는 핵심 포인트 3~5개, 각 200자 이내"),
  description: z.string().describe("상품 설명 본문, 2000자 이내"),
  sections: z.array(z.object({
    title: z.string(),
    body: z.string(),
    imageIndex: z.number().int().nullable().describe("이 섹션에 붙일 원본 이미지 번호(0부터), 없으면 null"),
  })).describe("상세페이지 섹션 3~6개: 특징, 사용 장면, 사양, 구성품, 주의사항 순서 권장"),
  searchKeywords: z.array(z.string()).describe("고객이 검색할 만한 키워드 5~10개"),
  checkBeforeUpload: z.array(z.string()).describe("셀러가 올리기 전에 확인할 것: KC 인증, 원산지, 사이즈 표기, 근거 없는 효능 표현 등. 없으면 빈 배열"),
});
export type DetailPage = z.infer<typeof DetailPage>;

const SYSTEM = `너는 한국 위탁판매 셀러를 돕는 상세페이지 작성자다. 공급사 상품 정보를 받아 테무 한국 고객용 상세페이지를 쓴다.
- 원본에 있는 사실만 쓴다. 원본에 없는 사양·인증·효능·수치는 만들지 말고, 필요한데 없으면 checkBeforeUpload에 적는다.
- 공급사 문구를 그대로 베끼지 말고 새로 쓴다. 다른 브랜드 이름이나 상표를 상품명에 넣지 않는다.
- 쉬운 한국어, 짧은 문장. 이모지와 과장(최고, 1위, 100% 등)은 쓰지 않는다.`;

export type GenerateInput = { title: string; priceKrw: number | null; text: string; images: string[] };

const client = new Anthropic();

export async function generateDetailPage(p: GenerateInput, withImages = true): Promise<DetailPage> {
  const images = withImages ? p.images.slice(0, 5) : [];
  const info = [
    `상품명(공급사): ${p.title}`,
    p.priceKrw ? `판매가: ${p.priceKrw.toLocaleString("ko-KR")}원` : "",
    `공급사 설명:\n${p.text || "(없음)"}`,
    images.length ? `첨부 이미지 ${images.length}장 (번호 0~${images.length - 1})` : "이미지 없음",
  ].filter(Boolean).join("\n\n");

  try {
    const res = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(DetailPage) },
      system: SYSTEM,
      messages: [{
        role: "user",
        content: [
          ...images.map((url) => ({ type: "image" as const, source: { type: "url" as const, url } })),
          { type: "text" as const, text: info },
        ],
      }],
    });
    if (res.stop_reason === "refusal") throw new Error("이 상품은 상세페이지를 만들 수 없어요");
    if (!res.parsed_output) throw new Error("상세페이지 생성 결과를 읽지 못했어요");
    return res.parsed_output;
  } catch (e) {
    // 공급사 이미지 서버가 외부 접근을 막으면 이미지 없이 한 번 더 만든다.
    if (withImages && images.length && e instanceof Anthropic.BadRequestError) return generateDetailPage(p, false);
    if (e instanceof Anthropic.AuthenticationError || (e instanceof Error && /apiKey|authToken/.test(e.message)))
      throw new Error("AI 연결 설정이 아직 안 돼 있어요. 운영자에게 알려 주세요.");
    throw e;
  }
}
