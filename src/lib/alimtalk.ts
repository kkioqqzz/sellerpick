import crypto from "node:crypto";

// 카카오 알림톡. 솔라피 공식 API(solapi.com/developers/api)로 보내고, 카톡이 안 되면 문자로 바꿔 보낸다.
// 템플릿 문구는 README '알림톡'에 있다. 고객 이름·주소는 넣지 않고 공급처 전용 링크만 보낸다.
const TEMPLATES = { order: "KAKAO_TEMPLATE_ORDER", remind: "KAKAO_TEMPLATE_REMIND" } as const;
export type Notice = keyof typeof TEMPLATES;

export const alimtalkReady = (kind: Notice = "order") =>
  ["SOLAPI_API_KEY", "SOLAPI_API_SECRET", "KAKAO_PF_ID", TEMPLATES[kind]].every((k) => process.env[k]);

/** 한 통 보낸다. 접수되지 않으면 던진다. shortcut: 접수된 뒤 도착까지는 확인하지 않는다. 안 읽는 공급처가 많으면 발송 결과 조회를 붙인다. */
export async function sendAlimtalk(kind: Notice, to: string, variables: Record<string, string>) {
  const date = new Date().toISOString(), salt = crypto.randomBytes(16).toString("hex");
  const signature = crypto.createHmac("sha256", process.env.SOLAPI_API_SECRET!).update(date + salt).digest("hex");
  const from = process.env.SMS_FROM?.replace(/\D/g, "");
  const r = await fetch("https://api.solapi.com/messages/v4/send-many/detail", {
    method: "POST", signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/json", authorization: `HMAC-SHA256 apiKey=${process.env.SOLAPI_API_KEY}, date=${date}, salt=${salt}, signature=${signature}` },
    body: JSON.stringify({ messages: [{
      to, ...(from && { from }),
      kakaoOptions: { pfId: process.env.KAKAO_PF_ID, templateId: process.env[TEMPLATES[kind]], variables, disableSms: !from },
    }] }),
  });
  const body = await r.json().catch(() => null), failed = body?.failedMessageList?.[0];
  if (!r.ok || !body || failed) throw new Error(`알림톡을 보내지 못했어요: ${failed?.statusMessage ?? body?.errorMessage ?? `응답 ${r.status}`}`);
}
