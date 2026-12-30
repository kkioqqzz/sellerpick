"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="auth"><div className="card" role="alert">
      <h1>문제가 생겼어요</h1>
      <p className="sub" style={{ margin: "8px 0 20px" }}>저장한 내용은 그대로 있어요. 다시 해도 안 되면 잠시 뒤에 열어 주세요.</p>
      <button className="btn primary block" onClick={reset}>다시 열기</button>
    </div></main>
  );
}
