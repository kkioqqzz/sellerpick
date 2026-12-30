import Link from "next/link";
import type { ReactNode } from "react";

/** 전자상거래법에 따라 보여 줘야 하는 사업자 정보와 규정 링크. 값은 서버 설정(BIZ_INFO)에서 온다. */
export function LegalFooter() {
  return (
    <footer className="legal">
      <p><Link href="/terms">이용약관</Link> · <Link href="/privacy"><b>개인정보 처리방침</b></Link> · <Link href="/refund">환불 규정</Link></p>
      {process.env.BIZ_INFO && <p>{process.env.BIZ_INFO}</p>}
      {process.env.SUPPORT_EMAIL && <p>고객센터 <a href={`mailto:${process.env.SUPPORT_EMAIL}`}>{process.env.SUPPORT_EMAIL}</a></p>}
    </footer>
  );
}

export const LEGAL_DATE = "2026년 12월 22일";
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="app"><main className="screen noTab">
      <p className="brand" style={{ padding: 0 }}><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></p>
      <article className="card doc"><h1>{title}</h1><p className="sub small">시행일 {LEGAL_DATE}</p>{children}</article>
      <LegalFooter />
    </main></div>
  );
}
