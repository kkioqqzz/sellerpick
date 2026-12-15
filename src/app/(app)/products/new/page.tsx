import { requireSeller } from "@/lib/auth";
import { createManualAction } from "../../../actions";
import { Flash, Top, type Search } from "@/components/ui";
import { ProductFields } from "@/components/product-fields";
import { listSuppliers } from "@/lib/suppliers";

export default async function NewProduct({ searchParams }: { searchParams: Search }) {
  const suppliers = await listSuppliers((await requireSeller()).id);
  return (
    <>
      <Top title="상품 직접 입력" back="/products" />
      <p className="sub" style={{ marginBottom: 12 }}>공급사 페이지를 못 가져올 때 써요.</p>
      <Flash searchParams={searchParams} />
      <form className="card" action={createManualAction}>
        <ProductFields suppliers={suppliers} />
        <div className="actions"><button className="btn primary">저장</button></div>
      </form>
    </>
  );
}
