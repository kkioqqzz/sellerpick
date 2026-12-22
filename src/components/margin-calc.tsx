"use client";

import { useState } from "react";
import { priceFor, profitOf } from "@/lib/margin";

const FIELDS = [["price", "판매가 (원)", 12900], ["cost", "공급가 (원)", 6000], ["ship", "배송비 (원, 내가 낼 때만)", 0], ["fee", "판매처 수수료 (%)", 10], ["ad", "광고비 (판매가의 %)", 0], ["want", "남기고 싶은 마진 (%)", 20]] as const;
const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;

export function MarginCalc() {
  const [v, set] = useState<Record<string, string>>(Object.fromEntries(FIELDS.map(([k, , d]) => [k, String(d)])));
  const n = Object.fromEntries(FIELDS.map(([k]) => [k, Number(v[k].replace(/[^\d.]/g, "")) || 0])) as Record<(typeof FIELDS)[number][0], number>;
  const left = profitOf(n), want = priceFor(n);
  return (
    <>
      <div className="card" aria-live="polite">
        <p className="sub small">한 개 팔면 남는 돈</p>
        <p className="big" style={{ color: left < 0 ? "var(--red)" : undefined }}>{won(left)}</p>
        <p className="sub small">마진율 {n.price ? ((left / n.price) * 100).toFixed(1) : "0"}%. {want ? `마진 ${n.want}%를 남기려면 ${won(want)}에 팔아야 해요.` : "수수료와 광고비가 커서 이 마진은 남길 수 없어요."}</p>
      </div>
      <div className="card">
        <div className="grid2">
          {FIELDS.map(([k, label]) => (
            <div key={k}><label htmlFor={k} style={{ marginTop: 0 }}>{label}</label>
              <input id={k} inputMode="decimal" value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} /></div>
          ))}
        </div>
        <p className="hint">부가세와 소득세는 빼지 않은 금액이에요.</p>
      </div>
    </>
  );
}
