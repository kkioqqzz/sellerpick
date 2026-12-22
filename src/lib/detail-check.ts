// 만든 상세페이지에서 원본에 근거 없는 숫자·약속·과장을 찾는다. 막지 않고, 한 번 고치게 한 뒤 남은 건 셀러에게 알린다.

export type Issue = { path: string; text: string; why: string; ban?: boolean };

const CLAIMS = [
  "정품", "보증", "환불", "교환", "무료배송", "무료 배송", "100%", "1위", "최저가", "국내산", "국산", "유기농", "무농약", "무첨가",
  "천연", "인증", "특허", "KC", "식약처", "FDA", "임상", "치료", "완치", "예방", "피부과",
];
const HYPE = ["최고", "혁신적", "완벽", "놀라운", "압도적", "독보적", "극강", "역대급", "기적", "마법"];
// 셀러에게만 보이는 칸은 검사하지 않는다.
// photos(AI가 사진에서 읽은 것)와 shots(영어 촬영 지시)도 고객에게 안 보인다.
// conflicts(원본끼리 어긋난 곳)·active도 셀러에게만 보인다.
const SKIP = new Set(["hook", "checkBeforeUpload", "searchKeywords", "productType", "palette", "font", "order", "photos", "shots", "conflicts", "active", "colors"]);

// 업종별 표현 규칙. ban: 원본에 있어도 못 쓰는 말(법으로 막힌 표현), need: 원본에 근거가 있을 때만 쓰는 말.
// 출처: 식품표시광고법(질병 예방·치료 효능, 건강기능식품 오인), 화장품법(의약품 오인, 기능성은 심사받은 것만), 전기용품안전법·어린이제품안전법(인증).
type Rule = { words: string[]; why: string; ban?: boolean };
const DISEASE = ["치료", "완치", "예방", "항암", "당뇨", "고혈압", "아토피", "염증", "질병", "처방"];
const FOOD: Rule[] = [
  { words: DISEASE, why: "식품은 질병 예방·치료 효과를 말할 수 없어요", ban: true },
  { words: ["면역력", "해독", "디톡스", "혈당", "혈압", "콜레스테롤", "혈액순환", "노화 방지", "살 빠", "체지방", "숙취"], why: "건강기능식품처럼 보이는 표현이라 원본 근거가 필요해요" },
];
export const TYPE_RULES: Partial<Record<string, Rule[]>> = {
  fresh: FOOD,
  processed: FOOD,
  supplement: [
    { words: DISEASE, why: "건강기능식품도 질병 예방·치료 효과는 말할 수 없어요", ban: true },
    { words: ["면역력", "혈행", "기억력", "체지방", "혈당", "관절", "눈 건강", "피로", "장 건강"], why: "기능성 문구는 식약처 인정 문구 그대로만 써요" },
  ],
  beauty: [
    { words: [...DISEASE, "재생", "세포", "의약품", "흉터", "상처", "살균", "소염", "진통", "독소"], why: "화장품을 의약품처럼 말할 수 없어요", ban: true },
    { words: ["미백", "주름 개선", "주름개선", "자외선 차단", "탈모", "여드름", "기능성", "저자극", "무자극", "피부과", "비건", "민감성"], why: "기능성 심사·시험 근거가 원본에 있어야 해요" },
  ],
  pet: [
    { words: DISEASE, why: "반려동물 상품도 질병 치료·예방 효과는 말할 수 없어요", ban: true },
    { words: ["면역력", "관절", "눈물 자국", "기호성"], why: "효과 표현은 원본 근거가 필요해요" },
  ],
  baby: [{ words: ["무독성", "무해", "안전 인증", "유해물질"], why: "유아용품 안전 표현은 시험·인증 근거가 있어야 해요" }],
  appliance: [{ words: ["전자파", "방수", "IPX", "에너지 효율", "1등급", "저소음", "무소음"], why: "전기용품 성능·인증 표현은 원본 근거가 필요해요" }],
  kitchen: [{ words: ["식품용", "BPA", "무독성", "열탕", "전자레인지"], why: "주방용품 소재·사용 표현은 원본 근거가 필요해요" }],
};
const ALL_TYPES: Rule[] = [{ words: ["항균", "친환경", "무독성", "살균"], why: "시험 근거가 필요한 표현이에요" }];

// "정제수 없이", "색소 무첨가"처럼 뺐다고 한 것이 원본 성분표에 들어 있으면 어긋남이다.
const FREE_FROM = /([가-힣A-Za-z]{2,8})\s?(?:없이|무첨가|프리|-?free)/gi;
const INGREDIENTS = /전성분|성분|원재료|원료/;

function strings(v: unknown, path: string, out: [string, string][]) {
  if (typeof v === "string") out.push([path, v]);
  else if (Array.isArray(v)) v.forEach((x, i) => strings(x, `${path}.${i}`, out));
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) if (!(path === "" && SKIP.has(k))) strings(x, path ? `${path}.${k}` : k, out);
  return out;
}

const digits = (s: string) => s.replace(/(\d),(?=\d{3})/g, "$1");

export function checkDetail(detail: object, source: string, productType?: string): Issue[] {
  const src = digits(source).toLowerCase();
  const issues: Issue[] = [];
  const rules = [...ALL_TYPES, ...((productType && TYPE_RULES[productType]) || [])];
  const banned = new Set(rules.filter((r) => r.ban).flatMap((r) => r.words));
  const at = source.search(INGREDIENTS);
  const listed = at < 0 ? "" : source.slice(at);
  for (const [path, text] of strings(detail, "", [])) {
    for (const m of digits(text).matchAll(/\d+(?:\.\d+)?/g)) {
      // 1~3 같은 작은 수는 "2가지", "3단계" 같은 셈이라 넘어간다.
      if (Number(m[0]) <= 3 || src.includes(m[0])) continue;
      issues.push({ path, text: m[0], why: "원본에 없는 숫자" });
    }
    for (const w of CLAIMS) if (text.includes(w) && !src.includes(w.toLowerCase())) issues.push({ path, text: w, why: "원본에 없는 약속·인증" });
    for (const w of HYPE) if (text.includes(w)) issues.push({ path, text: w, why: "과장 표현" });
    for (const r of rules) for (const w of r.words) {
      if (!text.includes(w)) continue;
      if (r.ban) issues.push({ path, text: w, why: r.why, ban: true });
      else if (!banned.has(w) && !src.includes(w.toLowerCase())) issues.push({ path, text: w, why: r.why });
    }
    for (const m of text.matchAll(FREE_FROM)) {
      const x = m[1];
      // 성분표에서 "X 없이" 꼴이 아닌 X가 한 번이라도 나오면 들어 있는 것
      const rest = listed.replace(new RegExp(`${x}\\s?(?:없이|무첨가|프리|-?free)`, "gi"), "");
      if (listed && rest.includes(x)) issues.push({ path, text: m[0], why: `원본 성분표에 ${x}이(가) 있어요` });
    }
  }
  // 같은 자리·같은 말은 한 번만(법으로 막힌 이유가 있으면 그것을 남긴다)
  const seen = new Map<string, Issue>();
  for (const i of issues) {
    const k = `${i.path}\u0000${i.text}`;
    if (!seen.has(k) || i.ban) seen.set(k, i);
  }
  return [...seen.values()];
}

export const issueNotes = (issues: Issue[]) =>
  [...new Set(issues.map((i) => `${i.ban ? "쓸 수 없는 표현" : "근거 확인"}: "${i.text}" (${i.why})`))];
