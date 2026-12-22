import Link from "next/link";

export default function NotFound() {
  return (
    <main className="auth"><div className="card">
      <h1>없는 화면이에요</h1>
      <p className="sub" style={{ margin: "8px 0 20px" }}>주소가 바뀌었거나 지워진 화면이에요.</p>
      <Link className="btn primary block" href="/">처음으로</Link>
    </div></main>
  );
}
