import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { shopBySlug, visitorConversation } from "@/lib/cs";
import { customerSayAction } from "../../actions";
import { Flash, type Search } from "@/components/ui";
import { AutoRefresh } from "@/components/auto-refresh";

export const metadata = { title: "고객 상담", robots: { index: false, follow: false }, referrer: "no-referrer" };

// 고객용 상담 화면: 로그인 없이 가게 링크로 열린다. 고객은 쿠키 토큰으로 자기 대화만 본다.
export default async function CustomerChat({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Search }) {
  const { slug } = await params;
  const shop = await shopBySlug(slug);
  if (!shop) notFound();
  const conv = await visitorConversation(shop.seller_id, (await cookies()).get(`sp_cs_${slug}`)?.value);
  const name = shop.store_name || "판매자";

  return (
    <main className="main" style={{ margin: "0 auto", maxWidth: 640 }}>
      {conv?.status === "handoff" && <AutoRefresh seconds={15} />}
      <div className="head"><div>
        <h1>{name} 상담</h1>
        <p className="sub">배송·교환·반품을 물어보세요. 주문 조회는 주문번호와 받는 분 연락처 끝 4자리를 함께 적어 주세요.</p>
      </div></div>
      <Flash searchParams={searchParams} />
      <div className="chat">
        {!conv && <p className="msg"><span className="who">{name}</span>안녕하세요! 무엇을 도와드릴까요?</p>}
        {conv?.messages.map((m) => (
          <p key={m.id} className={`msg ${m.role === "customer" ? "mine" : ""}`}>
            <span className="who">{m.role === "customer" ? "나" : m.role === "seller" ? name : `${name} AI 상담`}</span>{m.body}
          </p>
        ))}
        {conv?.status === "handoff" && <p className="sub small" style={{ textAlign: "center" }}>담당자가 확인하고 있어요. 답이 오면 여기에 보여요.</p>}
      </div>
      <form className="card" action={customerSayAction.bind(null, slug)}>
        <label htmlFor="body" style={{ marginTop: 0 }}>메시지</label>
        <textarea id="body" name="body" required maxLength={1000} placeholder="궁금한 점을 적어 주세요" style={{ minHeight: 72 }} />
        <div className="actions"><button className="btn primary">보내기</button></div>
        <p className="sub small" style={{ marginTop: 8 }}>{shop.hours && `답변 시간: ${shop.hours} · `}AI가 먼저 답하고, 필요하면 담당자가 이어서 답해요.</p>
      </form>
    </main>
  );
}
