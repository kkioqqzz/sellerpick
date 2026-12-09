import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { CONNECT_TYPES, listSuppliers } from "@/lib/suppliers";
import { createSupplierAction } from "../../actions";
import { Flash, won, type Search } from "@/components/ui";

export default async function Suppliers({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const suppliers = await listSuppliers(s.id);
  return (
    <>
      <div className="head"><div><h1>공급사</h1><p className="sub">어떤 공급사든 추가할 수 있어요. 연결 방식만 고르면 돼요</p></div></div>
      <Flash searchParams={searchParams} />
      {suppliers.length > 0 && (
        <div className="panel">
          {suppliers.map((x) => (
            <Link key={x.id} className="row" href={`/suppliers/${x.id}`}>
              <div className="grow"><p className="title">{x.name}</p><p className="sub small">{CONNECT_TYPES[x.connect_type]}{x.contact_email && ` · ${x.contact_email}`}</p></div>
              {x.open_count > 0 && <span className="dot blue">송장 대기 {x.open_count}</span>}
              {x.unpaid_krw > 0 && <span className="dot">지급할 돈 {won(x.unpaid_krw)}</span>}
              <span className="sub">›</span>
            </Link>
          ))}
        </div>
      )}
      <form className="card" action={createSupplierAction}>
        <h2>공급사 추가</h2>
        <label htmlFor="name">공급사 이름</label>
        <input id="name" name="name" required />
        <label htmlFor="connectType">연결 방식</label>
        <select id="connectType" name="connectType" defaultValue="link">
          <option value="link">공급사 전용 링크: 공급사가 링크에서 주문 보고 송장 입력</option>
          <option value="email">이메일 발주서: 발주서 엑셀을 메일로 보내고, 송장은 링크로 받기</option>
          <option value="api">API 연동 도매몰: 연동 준비 중이라 지금은 전용 링크로 동작</option>
        </select>
        <label htmlFor="email">담당자 이메일 (이메일 발주서일 때 필수)</label>
        <input id="email" name="email" type="email" />
        <label htmlFor="memo">메모 (입금 계좌 등)</label>
        <input id="memo" name="memo" />
        <div className="actions"><button className="btn primary">추가</button></div>
      </form>
    </>
  );
}
