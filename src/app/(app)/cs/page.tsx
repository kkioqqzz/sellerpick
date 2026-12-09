import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { getCsSettings, listConversations } from "@/lib/cs";
import { CREDIT_COST } from "@/lib/plans";
import { saveCsAction } from "../../actions";
import { Flash, type Search } from "@/components/ui";

const when = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const STATE = { bot: ["green", "AI가 답하는 중"], handoff: ["red", "셀러 답 필요"], closed: ["", "끝남"] } as const;

export default async function Cs({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const [st, convs] = await Promise.all([getCsSettings(s.id), listConversations(s.id)]);
  const link = `${process.env.APP_URL ?? ""}/c/${st.public_slug}`;
  const waiting = convs.filter((c) => c.status === "handoff");
  const rest = convs.filter((c) => c.status !== "handoff");

  return (
    <>
      <div className="head"><div><h1>AI 상담</h1><p className="sub">상담봇이 셀러님 정보로 답하고, 모르는 건 셀러님께 넘겨요</p></div></div>
      <Flash searchParams={searchParams} ok={{ saved: "저장했어요.", closed: "상담을 끝냈어요. 고객이 다시 물으면 상담봇이 먼저 받아요." }} />

      <h2>답을 기다리는 상담 {waiting.length}</h2>
      {waiting.length ? (
        <div className="panel">
          {waiting.map((c) => (
            <Link key={c.id} className="row" href={`/cs/${c.id}`}>
              <div className="grow"><p className="title">{c.last_body}</p><p className="sub small">{c.handoff_reason} · {when(c.updated_at)}</p></div>
              {c.seller_unread && <span className="badge" aria-label="새 메시지">N</span>}
              <span className="sub">›</span>
            </Link>
          ))}
        </div>
      ) : <p className="sub" style={{ marginBottom: 16 }}>셀러님이 답할 상담이 없어요.</p>}

      {rest.length > 0 && (
        <>
          <h2>최근 상담</h2>
          <div className="panel">
            {rest.slice(0, 30).map((c) => (
              <Link key={c.id} className="row" href={`/cs/${c.id}`}>
                <div className="grow"><p className="title">{c.last_body}</p><p className="sub small">{when(c.updated_at)}</p></div>
                <span className={`dot ${STATE[c.status][0]}`}>{STATE[c.status][1]}</span>
              </Link>
            ))}
          </div>
        </>
      )}

      <form className="card" action={saveCsAction}>
        <h2>상담봇 정보</h2>
        <p className="sub small">상담봇은 여기 적은 내용과 주문 상태로만 답해요. 환불·교환 결정이나 모르는 질문은 셀러님께 넘겨요. 답 한 번에 크레딧 {CREDIT_COST.csAnswer}개를 써요.</p>
        <label htmlFor="storeName">가게 이름</label>
        <input id="storeName" name="storeName" defaultValue={st.store_name} placeholder={s.name} />
        <label htmlFor="shipping">배송 안내 (필수)</label>
        <textarea id="shipping" name="shipping" defaultValue={st.shipping_info} placeholder="예: 결제 후 1~2일 안에 보내고, 받기까지 2~3일 걸려요. 택배사는 CJ대한통운이에요." />
        <label htmlFor="returns">교환·반품 안내 (필수)</label>
        <textarea id="returns" name="returns" defaultValue={st.return_policy} placeholder="예: 받은 날부터 7일 안에 테무 앱에서 신청해 주세요. 단순 변심은 왕복 배송비가 들어요." />
        <label htmlFor="hours">답변 가능 시간</label>
        <input id="hours" name="hours" defaultValue={st.hours} placeholder="예: 평일 10시~18시" />
        <label htmlFor="faq">자주 묻는 질문</label>
        <textarea id="faq" name="faq" defaultValue={st.extra_faq} placeholder={"예: Q. 세탁기 써도 되나요?\nA. 손세탁을 권해요."} />
        <label className="check" style={{ marginTop: 16 }}><input type="checkbox" name="enabled" defaultChecked={st.enabled} /> 상담봇 켜기</label>
        <div className="actions"><button className="btn primary">저장</button></div>
        {st.enabled && (
          <>
            <label htmlFor="csLink">고객 상담 링크 (테무 상세페이지·문자에 붙여 넣으세요)</label>
            <input id="csLink" readOnly value={link} />
          </>
        )}
      </form>
    </>
  );
}
