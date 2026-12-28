/** 카톡·문자로 받은 송장 글을 그대로 붙여 넣는 칸. action 은 바인딩된 서버 액션. */
export function PasteTracking({ action, title }: { action: (f: FormData) => Promise<void>; title: string }) {
  return (
    <details style={{ margin: "12px 0" }}>
      <summary className="small" style={{ cursor: "pointer" }}><b>{title}</b></summary>
      <form action={action} style={{ marginTop: 8 }}>
        <textarea name="text" required rows={5} aria-label={title} placeholder={"CJ대한통운\n홍길동 1234-5678-9012\n김영희 1234-5678-9013"} />
        <p className="hint">받는 분 이름(또는 주문번호), 택배사, 송장번호가 있으면 읽어요. 하나로 딱 맞지 않는 줄은 넣지 않고 알려 드려요.</p>
        <button className="btn sm primary">송장 넣기</button>
      </form>
    </details>
  );
}
