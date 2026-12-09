import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { getCsSettings, listConversations } from "@/lib/cs";
import { CREDIT_COST } from "@/lib/plans";
import { toggleCsAction } from "../../actions";
import { Flash, Top, type Search } from "@/components/ui";
import { Toggle } from "@/components/app-frame";
import { I } from "@/components/icons";

const when = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const STATE = { bot: ["green", "AI가 답하는 중"], handoff: ["red", "셀러 답 필요"], closed: ["", "끝남"] } as const;

export default async function Cs({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const [st, convs] = await Promise.all([getCsSettings(s.id), listConversations(s.id)]);
  const link = `${process.env.APP_URL ?? ""}/c/${st.public_slug}`;
  const waiting = convs.filter((c) => c.status === "handoff");
  const rest = convs.filter((c) => c.status !== "handoff");
  const ready = !!(st.shipping_info.trim() && st.return_policy.trim());

  return (
    <>
      <Top title="AI 상담">
        <Link className="ib" href="/cs/setup" aria-label="상담 정보 설정"><I name="gear" /></Link>
      </Top>
      <Flash searchParams={searchParams} ok={{ closed: "상담을 끝냈어요. 고객이 다시 물으면 AI가 먼저 받아요." }} />

      <div className="panel">
        <form action={toggleCsAction} className="switch-card" style={{ padding: 20 }}>
          <span className="t"><b>AI 상담 켜기</b><small>고객 문의에 AI가 먼저 답해요. 답 1번에 {CREDIT_COST.csAnswer} 크레딧이에요.</small></span>
          <Toggle name="enabled" label="AI 상담 켜기" defaultChecked={st.enabled} autoSubmit />
        </form>
        {st.enabled ? (
          <div>
            <label htmlFor="csLink" style={{ marginTop: 0 }}>고객 상담 링크 · 테무 상세페이지나 문자에 붙여 넣으세요</label>
            <input id="csLink" readOnly value={link} />
          </div>
        ) : !ready && (
          <Link className="row" href="/cs/setup">
            <span className="ic"><I name="doc" /></span>
            <span className="t"><b>상담 정보부터 적어 주세요</b><small>배송·교환·반품 안내가 있어야 켤 수 있어요</small></span>
            <span className="dot red">필요</span>
          </Link>
        )}
      </div>

      <div className="minis">
        <div className="mini"><small>AI가 맡은 대화</small><b>{rest.filter((c) => c.status === "bot").length}</b></div>
        <div className="mini"><small>나에게 넘어온 대화</small><b className={waiting.length ? "bad" : ""}>{waiting.length}</b></div>
      </div>

      <div className="sec">
        <h2>직접 답해 주세요</h2>
        {waiting.length ? (
          <div className="panel">
            {waiting.map((c) => (
              <Link key={c.id} className="row" href={`/cs/${c.id}`}>
                <span className="ic"><I name="hand" /></span>
                <span className="t"><b>&ldquo;{c.last_body}&rdquo;</b><small>{c.handoff_reason}</small></span>
                <span className={`dot ${c.seller_unread ? "red" : ""}`}>{when(c.updated_at)}</span>
              </Link>
            ))}
          </div>
        ) : <p className="sub small">셀러님이 답할 상담이 없어요.</p>}
      </div>

      {rest.length > 0 && (
        <div className="sec">
          <h2>최근 대화</h2>
          <div className="panel">
            {rest.slice(0, 30).map((c) => (
              <Link key={c.id} className="row" href={`/cs/${c.id}`}>
                <span className="ic"><I name="chat" /></span>
                <span className="t"><b>{c.last_body}</b><small>{when(c.updated_at)}</small></span>
                <span className={`dot ${STATE[c.status][0]}`}>{STATE[c.status][1]}</span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
