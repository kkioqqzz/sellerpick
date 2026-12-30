"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { I } from "./icons";

const KEY = "sp-coach";
// 처음 홈에 온 셀러에게 다섯 군데를 짚어 준다. 글은 메인 앱 시안(seller-app)의 코치마크와 같다.
const STEPS: [selector: string, title: string, text: string][] = [
  [".dash .next", "할 일만 모아 둬요", "발송 기한, 발주서, 고객 문의처럼 셀러님이 할 일만 타일로 떠요. 버튼을 누르면 그 자리에서 끝나요."],
  ['.tabs a[href="/orders"]', "주문은 공급처별 발주서로", "새 주문은 공급처별로 묶여요. 파일을 받거나 메일로 보내고, 송장 파일을 올리면 판매처까지 등록돼요."],
  ['.tabs a[href="/cs"]', "고객 문의는 AI가 먼저", "AI가 상담 정보로 먼저 답하고, 모르는 질문만 셀러님께 넘겨요."],
  ['.tabs a[href="/products"]', "상세페이지는 링크 하나로", "공급처 상품 링크나 사진을 넣으면 상세페이지 1·2·3안을 만들어요. 이미지로 받아 판매처에 쓰세요."],
  ['.tabs a[href="/more"]', "연결과 크레딧은 더보기에", "판매처 API 키, 공급처 발주서 양식, 크레딧과 요금제는 여기 있어요."],
];
const seen = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return true; } };

/** 코치마크: 짚는 곳만 밝게 뚫고 아래에 말풍선. 건너뛰기·Esc·마지막 "시작하기"로 끝나고 다시 안 뜬다. */
export function Coach() {
  const path = usePathname();
  const [i, setI] = useState(-1);
  const [pos, setPos] = useState<{ hole: CSSProperties; tip: CSSProperties }>();
  const tip = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  const end = () => { try { localStorage.setItem(KEY, "1"); } catch {} setI(-1); setPos(undefined); };

  useEffect(() => { if (path === "/" && !seen()) setI(0); }, [path]);

  useLayoutEffect(() => {
    if (i < 0) return;
    const el = document.querySelector(STEPS[i][0]);
    if (!el) { if (i + 1 < STEPS.length) setI(i + 1); else end(); return; }
    const place = () => {
      const r = el.getBoundingClientRect(), pad = 6, gap = pad + 12;
      const rad = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12;
      const t = tip.current!, tw = t.offsetWidth, th = t.offsetHeight;
      setPos({
        hole: { top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2, borderRadius: Math.min(rad + pad, r.height / 2 + pad) },
        tip: {
          top: r.bottom + gap + th < innerHeight - 8 ? r.bottom + gap : Math.max(8, r.top - gap - th),
          left: Math.min(Math.max(16, r.left + r.width / 2 - tw / 2), innerWidth - tw - 16),
        },
      });
    };
    el.scrollIntoView({ block: "center", behavior: "instant" });
    place();
    requestAnimationFrame(() => next.current?.focus()); // 첫 칸은 자리 잡기 전까지 숨겨 둬서 다음 프레임에
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") end(); };
    addEventListener("resize", place); addEventListener("keydown", esc);
    return () => { removeEventListener("resize", place); removeEventListener("keydown", esc); };
  }, [i]);

  if (i < 0) return null;
  const [, title, text] = STEPS[i];
  const last = i === STEPS.length - 1;
  return (
    <div className="cm">
      <div className="cm-hole" style={pos?.hole} />
      <div className="cm-tip" ref={tip} style={pos?.tip ?? { visibility: "hidden" }} role="dialog" aria-modal="true" aria-labelledby="cmT" aria-describedby="cmD">
        <span className="cm-n">{i + 1} / {STEPS.length}</span>
        <h2 id="cmT">{title}</h2>
        <p id="cmD">{text}</p>
        <div className="cm-act">
          <button className="btn link" onClick={end}>건너뛰기</button>
          <button className="btn primary sm" ref={next} onClick={() => (last ? end() : setI(i + 1))}>{last ? "시작하기" : "다음"}</button>
        </div>
      </div>
    </div>
  );
}

/** 더보기의 "앱 사용법 다시 보기": 본 기록을 지우고 홈으로 가면 Coach가 다시 띄운다. */
export function CoachAgain() {
  return (
    <Link className="row" href="/" onClick={() => { try { localStorage.removeItem(KEY); } catch {} }}>
      <span className="t"><b>앱 사용법 다시 보기</b><small>처음 안내를 한 번 더 보여 드려요</small></span>
      <I name="chev" className="chev" />
    </Link>
  );
}
