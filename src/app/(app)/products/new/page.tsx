import { requireSeller } from "@/lib/auth";
import { createManualAction } from "../../../actions";
import { Flash, type Search } from "@/components/ui";
import { ProductFields } from "@/components/product-fields";
import { listSuppliers } from "@/lib/suppliers";

export default async function NewProduct({ searchParams }: { searchParams: Search }) {
  const suppliers = await listSuppliers((await requireSeller()).id);
  return (
    <>
      <div className="head"><div><h1>상품 직접 입력</h1><p className="sub">공급사 페이지를 못 가져올 때 써요</p></div></div>
      <Flash searchParams={searchParams} />
      <form className="card" action={createManualAction}>
        <ProductFields suppliers={suppliers} />
        <div className="actions"><button className="btn primary">저장</button></div>
      </form>
    </>
  );
}
