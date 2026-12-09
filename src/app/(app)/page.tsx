import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { balance } from "@/lib/credits";
import { listProducts } from "@/lib/products";
import { PLANS, hasFeature } from "@/lib/plans";
import { listOrders } from "@/lib/orders";
import { getAutomation } from "@/lib/automation";
import { unreadHandoffs } from "@/lib/cs";
import { won } from "@/components/ui";

const time = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

// 첫 화면은 세 가지만: 지금 할 일 하나, 상품 현황 한 줄, 자동화 상태 한 줄, 크레딧·요금제 한 줄.
export default async function Home() {
  const s = await requireSeller();
  const [products, credits, orders, handoffs, auto, [conn]] = await Promise.all([
    listProducts(s.id), withSeller(s.id, (tx) => balance(tx, s.id)), hasFeature(s.plan, "orderSync") ? listOrders(s.id) : [],
    unreadHandoffs(s.id), getAutomation(s.id),
    withSeller(s.id, (tx) => tx`select test_mode, last_sync_at, last_sync_error from store_connections where seller_id = ${s.id} and platform = 'temu'`),
  ]);
  const payHolds = orders.filter((o) => o.pay_hold_reason && !o.payout_id && o.status === "ordered");
  const newOrders = orders.filter((o) => o.status === "new").length;
  const pushFailed = orders.filter((o) => o.po_status === "push_failed").length;
  const count = (st: string) => products.filter((p) => p.status === st).length;
  const failed = products.find((p) => p.status === "upload_failed");
  const ready = products.find((p) => p.status === "generated");
  const draft = products.find((p) => p.status === "draft");

  const todo = handoffs
    ? { text: `고객 상담 ${handoffs}건이 셀러님 답을 기다려요`, href: "/cs", cta: "답하기" }
    : pushFailed
    ? { text: `테무에 송장 등록이 안 된 주문이 ${pushFailed}건 있어요`, href: "/orders", cta: "확인하기" }
    : newOrders
    ? { text: `새 주문 ${newOrders}건이 발주를 기다려요`, href: "/orders", cta: "발주하기" }
    : payHolds.length
    ? { text: `자동 지급이 보류된 발주가 ${payHolds.length}건 있어요 (${payHolds[0].pay_hold_reason})`, href: payHolds[0].supplier_id ? `/suppliers/${payHolds[0].supplier_id}` : "/orders", cta: "확인하기" }
    : failed
    ? { text: `업로드에 실패한 상품이 있어요: ${failed.title}`, href: `/products/${failed.id}`, cta: "확인하기" }
    : ready
      ? { text: `상세페이지가 준비됐어요: ${ready.title}`, href: `/products/${ready.id}`, cta: "테무에 올리기" }
      : draft
        ? { text: `상세페이지를 만들 상품이 있어요: ${draft.title}`, href: `/products/${draft.id}`, cta: "상세페이지 만들기" }
        : { text: "공급사 상품 링크를 넣으면 상세페이지를 만들어 드려요", href: "/products", cta: "상품 가져오기" };

  return (
    <>
      <div className="head"><div><h1>안녕하세요, {s.name}님</h1><p className="sub">오늘 할 일부터 보여 드릴게요</p></div></div>
      <div className="panel">
        <div className="row">
          <div className="grow"><p className="sub small">지금 할 일</p><p className="title">{todo.text}</p></div>
          <Link className="btn primary" href={todo.href}>{todo.cta}</Link>
        </div>
        <div className="row" style={{ gap: 24, flexWrap: "wrap" }}>
          <span className="sub small">상품 {products.length}개</span>
          <span className="dot">상세페이지 전 {count("draft")}</span>
          <span className="dot blue">업로드 대기 {count("generated")}</span>
          <span className="dot green">테무 등록됨 {count("uploaded")}</span>
          {count("upload_failed") > 0 && <span className="dot red">실패 {count("upload_failed")}</span>}
        </div>
        {hasFeature(s.plan, "orderSync") && (
          <Link className="row" href="/settings" style={{ gap: 24, flexWrap: "wrap" }}>
            <span className="sub small">자동화</span>
            {conn?.last_sync_error
              ? <span className="dot red">주문 수집 실패: {conn.last_sync_error}</span>
              : <span className={`dot ${conn && !conn.test_mode ? "green" : ""}`}>
                  {!conn || conn.test_mode ? "테스트 모드" : conn.last_sync_at ? `주문 수집 ${time(conn.last_sync_at)}` : "주문 수집 전"}
                </span>}
            <span className={`dot ${auto.auto_order ? "green" : ""}`}>자동 발주 {auto.auto_order ? "켜짐" : "꺼짐"}</span>
            <span className={`dot ${auto.auto_pay ? "green" : ""}`}>자동 지급 {auto.auto_pay ? "켜짐" : "꺼짐"}</span>
          </Link>
        )}
        <Link className="row" href="/credits">
          <span className="grow">크레딧 <b>{credits}</b> · {PLANS[s.plan].name} 요금제 ({won(PLANS[s.plan].priceKrw)}/월)</span>
          <span className="sub">›</span>
        </Link>
      </div>
    </>
  );
}
