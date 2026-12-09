import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSeller } from "@/lib/auth";
import { getConversation } from "@/lib/cs";
import { sellerReplyAction } from "../../../actions";
import { Flash, type Search } from "@/components/ui";
import { AutoRefresh } from "@/components/auto-refresh";

const WHO = { customer: "고객", bot: "AI 상담봇", seller: "셀러님" } as const;

export default async function Conversation({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const { id } = await params;
  const s = await requireSeller();
  const c = /^[0-9a-f-]{36}$/i.test(id) ? await getConversation(s.id, id) : null;
  if (!c) notFound();
  const reply = sellerReplyAction.bind(null, c.id);

  return (
    <>
      <AutoRefresh seconds={15} />
      <div className="head"><div>
        <p className="sub small"><Link href="/cs">AI 상담</Link> ›</p>
        <h1>상담</h1>
        <p className="sub">{c.status === "handoff" ? `셀러님 답이 필요해요 · ${c.handoff_reason ?? ""}` : c.status === "bot" ? "AI 상담봇이 답하는 중" : "끝난 상담"}</p>
      </div></div>
      <Flash searchParams={searchParams} />
      <div className="chat">
        {c.messages.map((m) => (
          <p key={m.id} className={`msg ${m.role === "customer" ? "" : "mine"}`}><span className="who">{WHO[m.role]}</span>{m.body}</p>
        ))}
      </div>
      <form className="card" action={reply}>
        <label htmlFor="body" style={{ marginTop: 0 }}>답장</label>
        <textarea id="body" name="body" required placeholder="고객에게 보낼 답을 적어 주세요" />
        <div className="actions">
          <button className="btn primary">보내기</button>
          <button className="btn" name="close" value="1" formNoValidate>보내고 상담 끝내기</button>
        </div>
      </form>
    </>
  );
}
