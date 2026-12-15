// 만든 상세페이지에서 원본에 근거 없는 숫자·약속·과장을 찾는다. 막지 않고, 한 번 고치게 한 뒤 남은 건 셀러에게 알린다.

export type Issue = { path: string; text: string; why: string };

const CLAIMS = [
  "정품", "보증", "환불", "교환", "무료배송", "무료 배송", "100%", "1위", "최저가", "국내산", "국산", "유기농", "무농약", "무첨가",
  "천연", "인증", "특허", "KC", "식약처", "FDA", "임상", "치료", "완치", "예방", "피부과",
];
const HYPE = ["최고", "혁신적", "완벽", "놀라운", "압도적", "독보적", "극강", "역대급", "기적", "마법"];
// 셀러에게만 보이는 칸은 검사하지 않는다.
// photos(AI가 사진에서 읽은 것)와 shots(영어 촬영 지시)도 고객에게 안 보인다.
const SKIP = new Set(["hook", "checkBeforeUpload", "searchKeywords", "productType", "palette", "font", "order", "photos", "shots"]);

function strings(v: unknown, path: string, out: [string, string][]) {
  if (typeof v === "string") out.push([path, v]);
  else if (Array.isArray(v)) v.forEach((x, i) => strings(x, `${path}.${i}`, out));
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) if (!(path === "" && SKIP.has(k))) strings(x, path ? `${path}.${k}` : k, out);
  return out;
}

const digits = (s: string) => s.replace(/(\d),(?=\d{3})/g, "$1");

export function checkDetail(detail: object, source: string): Issue[] {
  const src = digits(source).toLowerCase();
  const issues: Issue[] = [];
  for (const [path, text] of strings(detail, "", [])) {
    for (const m of digits(text).matchAll(/\d+(?:\.\d+)?/g)) {
      // 1~3 같은 작은 수는 "2가지", "3단계" 같은 셈이라 넘어간다.
      if (Number(m[0]) <= 3 || src.includes(m[0])) continue;
      issues.push({ path, text: m[0], why: "원본에 없는 숫자" });
    }
    for (const w of CLAIMS) if (text.includes(w) && !src.includes(w.toLowerCase())) issues.push({ path, text: w, why: "원본에 없는 약속·인증" });
    for (const w of HYPE) if (text.includes(w)) issues.push({ path, text: w, why: "과장 표현" });
  }
  return issues;
}

export const issueNotes = (issues: Issue[]) =>
  [...new Set(issues.map((i) => `근거 확인: "${i.text}" (${i.why})`))];
