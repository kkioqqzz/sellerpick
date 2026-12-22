import { requireSeller } from "@/lib/auth";
import { getCsSettings } from "@/lib/cs";
import { saveCsAction } from "../../../actions";
import { Flash, Top, type Search } from "@/components/ui";
import { I } from "@/components/icons";

export default async function CsSetup({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const st = await getCsSettings(s.id);
  return (
    <>
      <Top title="AI 상담 정보" back="/cs" />
      <Flash searchParams={searchParams} ok={{ saved: "저장했어요. 다음 질문부터 이 내용으로 답해요." }} />
      <div className="notice"><I name="shield" /><span>AI는 여기 적은 내용과 주문 상태로만 답해요. 여기 없는 질문이나 환불·교환 결정은 지어내지 않고 바로 셀러님께 넘겨요.</span></div>
      <form action={saveCsAction}>
        <label htmlFor="storeName">가게 이름</label>
        <input id="storeName" name="storeName" defaultValue={st.store_name} placeholder={s.name} />
        <label htmlFor="hours">상담 가능 시간</label>
        <input id="hours" name="hours" defaultValue={st.hours} placeholder="예: 평일 10:00~18:00, 주말 휴무" />
        <label htmlFor="shipping">배송 안내 <b className="req">필수</b></label>
        <textarea id="shipping" name="shipping" defaultValue={st.shipping_info} placeholder="예: 결제 후 1~2일 안에 보내고, 받기까지 2~3일 걸려요. 택배사는 CJ대한통운이에요." />
        <label htmlFor="returns">교환·반품 안내 <b className="req">필수</b></label>
        <textarea id="returns" name="returns" defaultValue={st.return_policy} placeholder="예: 받은 날부터 7일 안에 테무 앱에서 신청해 주세요. 단순 변심은 왕복 배송비가 들어요." />
        <p className="hint">환불은 AI가 처리하지 않고 신청 방법만 안내해요.</p>
        <label htmlFor="faq">자주 묻는 질문</label>
        <textarea id="faq" name="faq" defaultValue={st.extra_faq} placeholder={"예: Q. 세탁기 써도 되나요?\nA. 손세탁을 권해요."} />
        <button className="btn primary block sec">저장</button>
      </form>
    </>
  );
}
