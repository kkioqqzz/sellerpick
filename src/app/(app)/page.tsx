import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { balance, monthlyTopUp } from "@/lib/credits";
import { listProducts } from "@/lib/products";
import { PLANS, hasFeature } from "@/lib/plans";
import { listOrders, sheetGroups, shipUrgency } from "@/lib/orders";
import { getAutomation } from "@/lib/automation";
import { unreadHandoffs } from "@/lib/cs";
import { won } from "@/components/ui";
import { I } from "@/components/icons";

const time = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

// 첫 화면은 판 하나에 세 가지만: 지금 할 일 하나(나머지는 접어 둠), 테무 상품 현황, 자동화 상태 한 줄.
export default async function Home() {
  const s = await requireSeller();
  const orderOn = hasFeature(s.plan, "orderSync");
  const [products, credits, orders, sheets, handoffs, auto, [conn]] = await Promise.all([
    listProducts(s.id), withSeller(s.id, async (tx) => (await monthlyTopUp(tx, s.id, s.plan), balance(tx, s.id))), orderOn ? listOrders(s.id) : [], orderOn ? sheetGroups(s.id) : [],
    unreadHandoffs(s.id), getAutomation(s.id),
    withSeller(s.id, (tx) => tx`
      select count(*)::int as n, max(last_sync_at) as last_sync_at, string_agg(platform || ': ' || last_sync_error, ' / ') as last_sync_error
      from store_connections where not test_mode`),
  ]);
  const payHolds = orders.filter((o) => o.pay_hold_reason && !o.payout_id && o.status === "ordered");
  const newOrders = orders.filter((o) => o.status === "new").length;
  const unsent = sheets.reduce((n, g) => n + g.fresh, 0);
  const pushFailed = orders.filter((o) => o.po_status === "push_failed").length;
  const late = orders.filter((o) => shipUrgency(o) === "late").length;
  const soon = orders.filter((o) => shipUrgency(o) === "soon").length;
  const planDays = s.plan_until ? Math.ceil((new Date(s.plan_until).getTime() - Date.now()) / 864e5) : null;
  const count = (st: string) => products.filter((p) => p.status === st).length;
  const failed = products.find((p) => p.status === "upload_failed");
  const ready = products.find((p) => p.status === "generated");
  const draft = products.find((p) => p.status === "draft");

  type Todo = { title: string; sub: string; href: string; cta: string };
  const todos: Todo[] = [
    (late || soon) && { title: late ? "발송 기한 지난 주문" : "오늘 발송 마감", sub: late ? `${late}건이 발송 기한을 넘겼어요${soon ? ` · 오늘 마감 ${soon}건` : ""}` : `${soon}건이 24시간 안에 발송돼야 해요`, href: "/orders", cta: "확인하기" },
    handoffs && { title: "고객 상담 답하기", sub: `${handoffs}건이 셀러님 답을 기다려요`, href: "/cs", cta: "답하기" },
    pushFailed && { title: "송장 다시 등록", sub: `판매처에 송장 등록이 안 된 주문 ${pushFailed}건`, href: "/orders", cta: "확인하기" },
    newOrders && { title: "공급처 정하기", sub: `공급처가 안 정해진 주문 ${newOrders}건`, href: "/orders", cta: "정하기" },
    unsent && { title: "발주서 보내기", sub: `${sheets.filter((g) => g.fresh).map((g) => g.name).join(", ")} · ${unsent}건`, href: "/orders", cta: "보내기" },
    payHolds.length && { title: "보류된 지급 확인", sub: `${payHolds.length}건 · ${payHolds[0].pay_hold_reason}`,
      href: payHolds[0].supplier_id ? `/suppliers/${payHolds[0].supplier_id}` : "/orders", cta: "확인하기" },
    failed && { title: "업로드 실패 확인", sub: failed.title, href: `/products/${failed.id}`, cta: "확인하기" },
    ready && { title: "테무에 올리기", sub: `상세페이지 준비됨 · ${ready.title}`, href: `/products/${ready.id}`, cta: "올리기" },
    draft && { title: "상세페이지 만들기", sub: draft.title, href: `/products/${draft.id}`, cta: "만들기" },
    s.plan !== "free" && planDays != null && planDays <= 7 && { title: "요금제 연장", sub: `${PLANS[s.plan].name} 요금제가 ${planDays}일 남았어요. 끝나면 주문 수집·자동화가 멈춰요`, href: "/credits", cta: "연장하기" },
  ].filter((x): x is Todo => !!x);
  const [next, ...rest] = todos;
  const syncBad = !!conn?.last_sync_error;
  const live = conn.n > 0;

  return (
    <>
      <div className="top">
        <img src="/logo.svg" alt="" width={40} height={32} />
        <div style={{ flex: 1 }}>
          <h1>{s.name}</h1>
          <span className={`dot ${live ? "green" : ""}`}>{live ? `판매처 ${conn.n}곳 연결됨` : "테스트 모드"}</span>
        </div>
        <Link className="ib" href="/more" aria-label="더보기"><I name="gear" /></Link>
      </div>

      <div className="dash">
        <div className="next">
          <p className="nlbl">지금 할 일{todos.length > 0 && <b>{todos.length}개</b>}</p>
          <div className="ntask">
            <div>
              <h2>{next?.title ?? "상품 가져오기"}</h2>
              <p>{next?.sub ?? "공급사 상품 링크를 넣으면 상세페이지를 만들어 드려요"}</p>
            </div>
            <Link className="btn primary block" href={next?.href ?? "/products"}>{next?.cta ?? "가져오기"}</Link>
          </div>
          {rest.length > 0 && (
            <details>
              <summary>남은 할 일 {rest.length}개<I name="chev" className="chev" /></summary>
              {rest.map((x) => (
                <Link key={x.title} className="trow" href={x.href}>
                  <span className="t"><b>{x.title}</b><small>{x.sub}</small></span><span className="go">{x.cta}</span>
                </Link>
              ))}
            </details>
          )}
        </div>

        <div className="blk">
          <Link className="bhead" href="/products"><span>테무에 올린 상품</span><I name="chev" className="chev" /></Link>
          <p className="big" style={{ marginTop: 8 }}>{count("uploaded")}개</p>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 8 }}>
            <span className="dot">상세페이지 전 {count("draft")}</span>
            <span className="dot blue">업로드 대기 {count("generated")}</span>
            {count("upload_failed") > 0 && <span className="dot red">실패 {count("upload_failed")}</span>}
          </div>
        </div>

        <Link className="sline" href={hasFeature(s.plan, "orderSync") ? "/automation" : "/credits"}>
          <span className="t">
            <b>{syncBad ? "주문 수집이 멈췄어요" : hasFeature(s.plan, "orderSync") ? `자동 발주 ${auto.auto_order ? "켜짐" : "꺼짐"} · 자동 지급 ${auto.auto_pay ? "켜짐" : "꺼짐"}` : `${PLANS[s.plan].name} 요금제`}</b>
            <small>
              {syncBad ? `${conn.last_sync_error} · ` : live && conn.last_sync_at ? `주문 수집 ${time(conn.last_sync_at)} · ` : ""}크레딧 {credits} · {PLANS[s.plan].name} {won(PLANS[s.plan].priceKrw)}/월
            </small>
          </span>
          {syncBad ? <span className="dot red">확인 필요</span> : <span className="dot green">정상</span>}
        </Link>
      </div>
    </>
  );
}
