import { notFound } from "next/navigation";
import { requireSeller } from "@/lib/auth";
import { getConversation } from "@/lib/cs";
import { sellerReplyAction } from "../../../actions";
import { Flash, Top, type Search } from "@/components/ui";
import { AutoRefresh } from "@/components/auto-refresh";

const at = (d: Date) => new Date(d).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit" });
const CLS = { customer: "cust", bot: "bot", seller: "me" } as const;
const WHO = { customer: "", bot: "AI · ", seller: "셀러님 · " } as const;

export default async function Conversation({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const { id } = await params;
  const s = await requireSeller();
  const c = /^[0-9a-f-]{36}$/i.test(id) ? await getConversation(s.id, id) : null;
  if (!c) notFound();

  return (
    <>
      <AutoRefresh seconds={15} />
      <Top title={c.status === "handoff" ? "셀러님 답이 필요해요" : c.status === "bot" ? "AI가 답하는 중" : "끝난 상담"} back="/cs" />
      <Flash searchParams={searchParams} />
      <div className="chat">
        {c.messages.map((m) => (
          <p key={m.id} className={`msg ${CLS[m.role]}`}>{m.body}<small>{WHO[m.role]}{at(m.created_at)}</small></p>
        ))}
        {c.status === "handoff" && <p className="sys">{c.handoff_reason ?? "AI가 넘겼어요"} · 셀러님께 넘겼어요</p>}
      </div>
      <form className="composer" action={sellerReplyAction.bind(null, c.id)}>
        <textarea name="body" required placeholder="고객에게 보낼 답" aria-label="답장" />
        <button className="btn primary">보내기</button>
        <button className="btn" name="close" value="1" formNoValidate title="보내고 상담 끝내기">끝내기</button>
      </form>
    </>
  );
}
