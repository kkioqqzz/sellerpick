import { openRequest, askLabel } from "@/lib/billing";
import { cancelBillingAction } from "@/app/actions";
import { won } from "./ui";

/** 기다리는 입금 신청: 얼마를 어디로 보내면 되는지. */
export async function PendingBilling({ sellerId, back }: { sellerId: string; back: string }) {
  const r = await openRequest(sellerId);
  if (!r) return null;
  return (
    <div className="card" id="billing">
      <h2>입금을 기다리고 있어요</h2>
      <p className="big">{won(r.amount_krw)}</p>
      <p style={{ marginTop: 8 }}><b>{process.env.BANK_ACCOUNT}</b></p>
      <p className="sub small">{askLabel(r)} · 입금자 {r.depositor}. 이 이름과 금액 그대로 보내 주시면 확인하는 대로 켜 드려요.</p>
      <form action={cancelBillingAction.bind(null, back)} className="actions"><button className="btn sm">신청 취소</button></form>
    </div>
  );
}
