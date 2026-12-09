import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { shopBySlug, visitorConversation } from "@/lib/cs";
import { customerSayAction } from "../../actions";
import { Flash, Top, type Search } from "@/components/ui";
import { AutoRefresh } from "@/components/auto-refresh";

export const metadata = { title: "고객 상담", robots: { index: false, follow: false }, referrer: "no-referrer" };

const at = (d: Date) => new Date(d).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" });

// 고객용 상담 화면: 로그인 없이 가게 링크로 열린다. 고객은 쿠키 토큰으로 자기 대화만 본다. 고객 말은 오른쪽.
export default async function CustomerChat({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Search }) {
  const { slug } = await params;
  const shop = await shopBySlug(slug);
  if (!shop) notFound();
  const conv = await visitorConversation(shop.seller_id, (await cookies()).get(`sp_cs_${slug}`)?.value);
  const name = shop.store_name || "판매자";

  return (
    <div className="app">
      <main className="screen noTab">
        {conv?.status === "handoff" && <AutoRefresh seconds={15} />}
        <Top title={`${name} 상담`} />
        <p className="sub small" style={{ marginTop: -12, marginBottom: 12 }}>
          배송·교환·반품을 물어보세요. 주문 조회는 주문번호와 받는 분 연락처 끝 4자리를 함께 적어 주세요.
        </p>
        <Flash searchParams={searchParams} />
        <div className="chat">
          {!conv && <p className="msg cust">안녕하세요! 무엇을 도와드릴까요?<small>{name}</small></p>}
          {conv?.messages.map((m) => (
            <p key={m.id} className={`msg ${m.role === "customer" ? "bot" : "cust"}`}>
              {m.body}<small>{m.role === "customer" ? "" : m.role === "seller" ? `${name} · ` : "AI 상담 · "}{at(m.created_at)}</small>
            </p>
          ))}
          {conv?.status === "handoff" && <p className="sys">담당자가 확인하고 있어요. 답이 오면 여기에 보여요</p>}
        </div>
        <form className="composer" action={customerSayAction.bind(null, slug)}>
          <textarea name="body" required maxLength={1000} placeholder="궁금한 점을 적어 주세요" aria-label="메시지" />
          <button className="btn primary">보내기</button>
        </form>
        <p className="hint">{shop.hours && `답변 시간: ${shop.hours} · `}AI가 먼저 답하고, 필요하면 담당자가 이어서 답해요.</p>
      </main>
    </div>
  );
}
