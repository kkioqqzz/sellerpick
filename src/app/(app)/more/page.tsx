import Link from "next/link";
import type { ReactNode } from "react";
import { isAdmin, requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { balance } from "@/lib/credits";
import { getAutomation } from "@/lib/automation";
import { listSuppliers } from "@/lib/suppliers";
import { INVITE, PLANS, hasFeature } from "@/lib/plans";
import { logOutAction } from "../../actions";
import { Top } from "@/components/ui";
import { I } from "@/components/icons";
import { CoachAgain } from "@/components/coach";

function Row({ href, title, sub, right }: { href: string; title: string; sub?: string; right?: ReactNode }) {
  return (
    <Link className="row" href={href}>
      <span className="t"><b>{title}</b>{sub && <small>{sub}</small>}</span>
      {right ?? <I name="chev" className="chev" />}
    </Link>
  );
}

export default async function More() {
  const s = await requireSeller();
  const [credits, auto, suppliers, [conn]] = await Promise.all([
    withSeller(s.id, (tx) => balance(tx, s.id)), getAutomation(s.id), listSuppliers(s.id),
    withSeller(s.id, (tx) => tx`select test_mode, access_token_enc from store_connections where seller_id = ${s.id} and platform = 'temu'`),
  ]);
  const claims = suppliers.reduce((n, x) => n + (x.claims_krw > 0 ? 1 : 0), 0);
  const pro = hasFeature(s.plan, "autoOrder");
  return (
    <>
      <Top title="더보기" />
      <div className="card row" style={{ padding: 16 }}>
        <span className="t"><b>{s.name}</b><small>{PLANS[s.plan].name} 요금제 · {s.email}</small></span>
        <Link className="btn sm" href="/settings#plans">요금제</Link>
      </div>

      <div className="panel sec">
        <Row href="/credits" title="크레딧" sub={`${credits} 남음`} />
        <Row href="/invite" title="친구 초대" sub={`친구가 유료로 시작하면 ${INVITE.paid} 크레딧`} />
        <Row href="/suppliers" title="공급사" sub={`${suppliers.length}곳`}
          right={claims > 0 ? <span className="dot red">환급 대기 {claims}곳</span> : undefined} />
        <Row href="/automation" title="자동 발주·자동 지급"
          sub={pro ? `자동 발주 ${auto.auto_order ? "켜짐" : "꺼짐"} · 자동 지급 ${auto.auto_pay ? "켜짐" : "꺼짐"}` : "프로 요금제"} />
      </div>

      <div className="panel sec">
        <Row href="/settings" title="테무 연결"
          right={!conn?.access_token_enc || conn.test_mode ? <span className="dot red">테스트 모드</span> : <span className="dot green">연결됨</span>} />
        <Row href="/cs/setup" title="AI 상담 정보" />
        {isAdmin(s.email) && <Row href="/admin" title="운영" sub="크레딧 충전·요금제 변경" />}
      </div>

      <div className="panel sec"><CoachAgain /></div>

      <form action={logOutAction} className="sec">
        <button className="btn link">로그아웃</button>
      </form>
    </>
  );
}
