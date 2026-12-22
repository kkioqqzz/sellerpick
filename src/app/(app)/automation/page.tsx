import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { hasFeature } from "@/lib/plans";
import { getAutomation } from "@/lib/automation";
import { listSuppliers } from "@/lib/suppliers";
import { saveAutomationAction } from "../../actions";
import { Flash, Top, won, type Search } from "@/components/ui";
import { Toggle } from "@/components/app-frame";
import { TimePicks } from "@/components/time-picks";
import { I } from "@/components/icons";

export default async function Automation({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const pro = hasFeature(s.plan, "autoOrder");
  const [auto, suppliers] = await Promise.all([getAutomation(s.id), listSuppliers(s.id)]);
  const trusted = suppliers.filter((x) => x.trusted);

  return (
    <>
      <Top title="자동 발주·자동 지급" back="/more" />
      <Flash searchParams={searchParams} ok={{ autoSaved: "자동화 설정을 저장했어요." }} />
      {!pro && (
        <div className="notice bad"><I name="lock" /><span>프로 요금제부터 쓸 수 있어요. 지금은 주문 화면에서 발주서를 받아 보내요. <Link href="/settings#plans">요금제 보기</Link></span></div>
      )}

      <form action={saveAutomationAction}>
        <fieldset disabled={!pro} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="panel">
            <label className="switch-card" style={{ margin: 0, padding: 20 }}>
              <span className="t"><b>자동 발주</b><small>발주서를 공급사 메일로 알아서 보내요</small></span>
              <Toggle name="autoOrder" label="자동 발주" defaultChecked={auto.auto_order} disabled={!pro} />
            </label>
            <label className="switch-card" style={{ margin: 0, padding: 20 }}>
              <span className="t"><b>자동 지급</b><small>발주하면 공급사 예치금에서 바로 지급해요</small></span>
              <Toggle name="autoPay" label="자동 지급" defaultChecked={auto.auto_pay} disabled={!pro} />
            </label>
          </div>
          <p className="hint">켜도 &lsquo;믿고 맡긴&rsquo; 공급사 주문만 자동으로 처리해요. 나머지는 주문 화면에서 발주서를 직접 보내면 돼요.</p>

          <label>발주서 보내는 시각</label>
          <TimePicks value={auto.order_times} />
          <p className="hint">시각을 정하면 그때까지 모인 새 발주를 공급사마다 한 번에 보내요. 다 비우면 주문이 들어올 때마다 보내요. 공급사마다 다르게 정하려면 공급사 화면에서 바꿔 주세요.</p>
          <label className="switch-card">
            <span className="t"><b>주말·공휴일은 쉬기</b><small>쉬는 날 들어온 주문은 다음 평일 첫 시각에 보내요</small></span>
            <Toggle name="skipHolidays" label="주말·공휴일은 쉬기" defaultChecked={auto.skip_holidays} disabled={!pro} />
          </label>

          <label htmlFor="perOrder">한 건 지급 한도</label>
          <input id="perOrder" name="perOrder" inputMode="numeric" defaultValue={auto.pay_per_order_limit_krw} />
          <label htmlFor="daily">하루 지급 한도</label>
          <input id="daily" name="daily" inputMode="numeric" defaultValue={auto.pay_daily_limit_krw} />
          <p className="hint">지금 한 건 {won(auto.pay_per_order_limit_krw)}, 하루 {won(auto.pay_daily_limit_krw)}까지. 넘거나 예치금이 모자라면 지급을 멈추고 주문 화면에 이유를 보여 드려요.</p>

          <div className="sec">
            <h2>믿고 맡긴 공급사 <small>{trusted.length}곳</small></h2>
            {trusted.length ? (
              <div className="panel">
                {trusted.map((x) => (
                  <Link key={x.id} className="row" href={`/suppliers/${x.id}`}>
                    <span className="t"><b>{x.name}</b><small>예치금 {won(x.deposit_krw)}</small></span>
                    <I name="chev" className="chev" />
                  </Link>
                ))}
              </div>
            ) : <p className="sub small">아직 없어요. 공급사와 송장까지 한 번 끝낸 뒤 공급사 화면에서 켤 수 있어요.</p>}
          </div>
          <button className="btn primary block sec">저장</button>
        </fieldset>
      </form>
    </>
  );
}
