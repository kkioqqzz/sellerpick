import { SOURCES, type Source } from "@/lib/marketers";

/** SNS별 클릭·가입·결제. 클릭 1위와 결제 1위가 다르면 어디에 힘을 줄지 알려 준다. */
export function SourceTable({ rows }: { rows: { source: Source; clicks: number; signups: number; sellers: number }[] }) {
  if (!rows.length) return <p className="sub">아직 들어온 사람이 없어요. SNS별 링크를 올리면 여기에 쌓여요.</p>;
  const top = (k: "clicks" | "sellers") => rows.reduce((a, b) => (b[k] > a[k] ? b : a));
  const pay = top("sellers"), click = top("clicks");
  return (
    <>
      <div className="tw"><table>
        <thead><tr><th>SNS</th><th>클릭</th><th>가입</th><th>결제</th><th>클릭 대비 결제</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.source}>
              <td>{SOURCES[r.source]}</td><td>{r.clicks.toLocaleString("ko-KR")}</td><td>{r.signups}</td><td><b>{r.sellers}</b></td>
              <td>{r.clicks ? `${((r.sellers / r.clicks) * 100).toFixed(1)}%` : "-"}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {pay.sellers > click.sellers && <p className="tip">클릭은 {SOURCES[click.source]}, 결제는 {SOURCES[pay.source]}에서 가장 많아요.</p>}
    </>
  );
}
