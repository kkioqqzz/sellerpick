import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { balance, monthlyTopUp } from "@/lib/credits";
import { listProducts } from "@/lib/products";
import { CREDIT_COST, PLANS, hasFeature } from "@/lib/plans";
import { listOrders, sheetGroups, shipUrgency } from "@/lib/orders";
import { getAutomation } from "@/lib/automation";
import { unreadHandoffs } from "@/lib/cs";
import { recentProfit } from "@/lib/settlement";
import { kstDay } from "@/lib/market-base";
import { Flash, won, type Search } from "@/components/ui";
import { I } from "@/components/icons";

const time = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** 최근 7일 하루 순이익 선. 숫자는 위 글에 있고 그림은 흐름만 보여 준다. */
function Spark({ days }: { days: { day: string; profit: number }[] }) {
  const v = days.map((d) => d.profit), lo = Math.min(0, ...v), hi = Math.max(1, ...v);
  const pt = (n: number, i: number) => [i * 50, 60 - ((n - lo) / (hi - lo)) * 56] as const;
  const line = v.map((n, i) => pt(n, i).join(",")).join(" "), zero = pt(0, 0)[1];
  return (
    <svg className="spark" viewBox="0 0 300 64" preserveAspectRatio="none" role="img" aria-label={`최근 7일 순이익: ${days.map((d) => `${Number(d.day.slice(8))}일 ${won(d.profit)}`).join(", ")}`}>
      <polygon points={`0,${zero} ${line} 300,${zero}`} fill="rgba(255,255,255,.16)" />
      <polyline points={line} fill="none" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// 첫 화면은 메인 앱 시안 B 위젯 타일: 오늘 순이익(보라) → 지금 할 일(막힌 것은 넓게, 세는 것은 반 칸) → 상태 한 줄.
export default async function Home({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const orderOn = hasFeature(s.plan, "orderSync");
  const [products, credits, orders, sheets, handoffs, auto, [conn], profit] = await Promise.all([
    listProducts(s.id), withSeller(s.id, async (tx) => (await monthlyTopUp(tx, s.id, s.plan), balance(tx, s.id))), orderOn ? listOrders(s.id) : [], orderOn ? sheetGroups(s.id) : [],
    unreadHandoffs(s.id), getAutomation(s.id),
    withSeller(s.id, (tx) => tx`
      select count(*)::int as n, max(last_sync_at) as last_sync_at, string_agg(platform || ': ' || last_sync_error, ' / ') as last_sync_error
      from store_connections where not test_mode`),
    orderOn ? recentProfit(s.id, kstDay(new Date())) : null,
  ]);
  const claims = orders.filter((o) => o.claim_at && !o.claim_done_at).length;
  const mallAlerts = products.filter((p) => p.mall_alert).length;
  const payHolds = orders.filter((o) => o.pay_hold_reason && !o.payout_id && o.status === "ordered");
  const newOrders = orders.filter((o) => o.status === "new" && (!o.claim_at || o.claim_done_at)).length;
  const unsent = sheets.reduce((n, g) => n + g.fresh, 0);
  const pushFailed = orders.filter((o) => o.po_status === "push_failed").length;
  const late = orders.filter((o) => shipUrgency(o) === "late").length;
  const soon = orders.filter((o) => shipUrgency(o) === "soon").length;
  const planDays = s.plan_until ? Math.ceil((new Date(s.plan_until).getTime() - Date.now()) / 864e5) : null;
  const count = (st: string) => products.filter((p) => p.status === st).length;
  const failed = products.find((p) => p.status === "upload_failed");
  const ready = products.find((p) => p.status === "generated");
  const draft = products.find((p) => p.status === "draft");

  type Task = { title: string; sub: string; href: string; cta: string; n?: number; bad?: boolean };
  const maybe: (Task | false | 0 | undefined | null)[] = [
    (late || soon) && { title: late ? "발송 기한 지난 주문" : "오늘 발송 마감", sub: late ? `${late}건이 발송 기한을 넘겼어요${soon ? `, 오늘 마감 ${soon}건` : ""}` : `${soon}건이 24시간 안에 발송돼야 해요`, href: "/orders", cta: "확인", bad: true },
    pushFailed && { title: "송장 다시 등록", sub: `판매처에 송장 등록이 안 된 주문 ${pushFailed}건`, href: "/orders", cta: "확인", bad: true },
    failed && { title: "업로드 실패 확인", sub: failed.title, href: `/products/${failed.id}`, cta: "확인", bad: true },
    s.plan !== "free" && planDays != null && planDays <= 7 && { title: "요금제 연장", sub: `${PLANS[s.plan].name} 요금제가 ${planDays}일 남았어요. 끝나면 주문 수집이 멈춰요`, href: "/settings#plans", cta: "연장", bad: true },
    unsent && { title: "발주서 보내기", n: unsent, sub: sheets.filter((g) => g.fresh).map((g) => g.name).join(", "), href: "/orders", cta: "보내기" },
    newOrders && { title: "공급처 정하기", n: newOrders, sub: "아직 안 정해진 주문", href: "/orders", cta: "정하기" },
    claims && { title: "취소·반품·교환", n: claims, sub: "처리는 판매처에서", href: "/orders#claims", cta: "확인" },
    handoffs && { title: "넘어온 문의", n: handoffs, sub: "AI가 못 답한 질문", href: "/cs", cta: "답하기" },
    payHolds.length && { title: "보류된 지급", n: payHolds.length, sub: payHolds[0].pay_hold_reason!,
      href: payHolds[0].supplier_id ? `/suppliers/${payHolds[0].supplier_id}` : "/orders", cta: "확인" },
    mallAlerts && { title: "도매 상품 바뀜", n: mallAlerts, sub: "품절이거나 공급가가 달라요", href: "/products", cta: "확인" },
    ready && { title: "테무에 올리기", sub: `상세페이지 준비됨, ${ready.title}`, href: `/products/${ready.id}`, cta: "올리기" },
    draft && { title: "상세페이지 만들기", sub: draft.title, href: `/products/${draft.id}`, cta: "만들기" },
  ];
  const tasks = maybe.filter((x): x is Task => !!x);
  if (!products.length) tasks.push({ title: "상품 가져오기", sub: "공급처 상품 링크를 넣으면 상세페이지를 만들어 드려요", href: "/products", cta: "가져오기" });
  // 막힌 것(넓게) → 세는 것(반 칸) → 나머지(넓게)
  const halves = tasks.filter((t) => t.n), wides = tasks.filter((t) => !t.n);
  const diff = profit && profit.today.profit - profit.yesterday.profit;
  const Wide = (t: Task) => (
    <Link key={t.title} className="tile w rowt" href={t.href}>
      <span className="t"><b>{t.title}</b><span className={`s ${t.bad ? "bad" : ""}`}>{t.sub}</span></span><span className="btn sm primary">{t.cta}</span>
    </Link>
  );
  const syncBad = !!conn?.last_sync_error;
  const live = conn.n > 0;

  return (
    <>
      <div className="hi">
        <div>
          <p>{new Date().toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "long" })}</p>
          <h1>안녕하세요,<br />{s.name}</h1>
        </div>
        <Link className="ib" href="/settings" aria-label="설정"><I name="gear" /></Link>
      </div>
      <Flash searchParams={searchParams} ok={{ verified: "이메일을 확인했어요. 이제 상세페이지를 만들 수 있어요.", verifySent: "확인 메일을 다시 보냈어요. 안 보이면 스팸함도 봐 주세요." }} />

      <div className="dash">
        {profit && (
          <Link className="tile w money" href="/settlement">
            <span className="mh">오늘 순이익<I name="chev" className="chev" /></span>
            <b className="hn">{won(profit.today.profit)}</b>
            <span className="s">{profit.today.orders ? `매출 ${won(profit.today.sale)}, 주문 ${profit.today.orders}건` : "오늘 들어온 주문이 아직 없어요"}</span>
            <Spark days={profit.days} />
            <span className="mf"><span>최근 7일</span><span>{diff ? `어제 하루보다 ${won(Math.abs(diff))} ${diff > 0 ? "많아요" : "적어요"}` : "수수료는 어림값"}</span></span>
          </Link>
        )}

        <section className="next">
          <h2>지금 할 일 {tasks.length > 0 && <small>{tasks.length}개</small>}</h2>
          <div className="tiles">
            {wides.filter((t) => t.bad).map(Wide)}
            {halves.map((t, i) => (
              <Link key={t.title} className={`tile ${halves.length % 2 && i === halves.length - 1 ? "w" : ""}`} href={t.href}>
                <small>{t.title}</small><b className="n">{t.n}건</b><span className="s">{t.sub}</span><span className="btn sm">{t.cta}</span>
              </Link>
            ))}
            {wides.filter((t) => !t.bad).map(Wide)}
            {!tasks.length && <div className="tile w rowt"><span className="t"><b>지금은 할 일이 없어요</b><span className="s">새 주문이나 문의가 생기면 여기에 떠요</span></span></div>}
          </div>
        </section>

        <div className="tiles">
          <Link className="tile" href="/credits"><small>크레딧</small><b className={`n ${credits < CREDIT_COST.detailPage ? "low" : ""}`}>{credits}</b><span className="s">상세페이지 {Math.floor(credits / CREDIT_COST.detailPage)}개분</span></Link>
          <Link className="tile" href="/products"><small>테무에 올린 상품</small><b className="n">{count("uploaded")}개</b><span className="s">{count("generated") ? `올릴 준비 ${count("generated")}개` : `상세페이지 전 ${count("draft")}개`}</span></Link>
          <Link className="tile w rowt" href="/settings">
            <span className={`dot ${syncBad ? "red" : live ? "green" : ""}`} aria-hidden="true" />
            <span className="t">
              <b>{syncBad ? "주문 수집이 멈췄어요" : live ? `판매처 ${conn.n}곳 연결됨` : "판매처를 연결해 주세요"}</b>
              <span className={`s ${syncBad ? "bad" : ""}`}>{syncBad ? conn.last_sync_error : !live ? "연결 전에는 테스트 모드로 움직여요" : !orderOn ? "주문 수집은 스탠다드 요금제부터예요" : `${conn.last_sync_at ? `주문 수집 ${time(conn.last_sync_at)}` : "곧 주문을 불러와요"}${auto.auto_order ? ", 자동 발주 켜짐" : ""}`}</span>
            </span>
            <I name="chev" className="chev" />
          </Link>
        </div>
      </div>
    </>
  );
}
