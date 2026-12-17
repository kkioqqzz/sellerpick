import { requireSeller } from "@/lib/auth";
import { inviteStats, myInviteCode } from "@/lib/invites";
import { INVITE } from "@/lib/plans";
import { Top } from "@/components/ui";

export default async function Invite() {
  const s = await requireSeller();
  const [code, st] = await Promise.all([myInviteCode(s.id), inviteStats(s.id)]);
  const link = `${process.env.APP_URL ?? ""}/signup?code=${code}`;
  return (
    <>
      <Top title="친구 초대" back="/more" />
      <div className="card">
        <p className="sub small">내 초대 코드</p>
        <p className="big">{code}</p>
        <label htmlFor="inviteLink">초대 링크 · 카톡이나 문자로 보내세요</label>
        <input id="inviteLink" readOnly value={link} />
      </div>

      <div className="panel sec">
        <div className="row"><span className="t"><b>친구가 가입하면</b><small>친구에게 {INVITE.invitee} 크레딧 선물</small></span></div>
        <div className="row"><span className="t"><b>친구가 첫 상세페이지를 만들면</b><small>나에게 {INVITE.activated} 크레딧 · 한 달 {INVITE.monthlyCap}명까지</small></span></div>
        <div className="row"><span className="t"><b>친구가 유료 요금제를 시작하면</b><small>나에게 {INVITE.paid} 크레딧 · 친구 1명당 1번</small></span></div>
      </div>

      <div className="card">
        <h2>내 초대 현황</h2>
        <table>
          <tbody>
            <tr><td>가입한 친구</td><td className="num">{st.joined}명</td></tr>
            <tr><td>첫 상세페이지 만든 친구</td><td className="num">{st.activated}명 (이번 달 {st.this_month}/{INVITE.monthlyCap})</td></tr>
            <tr><td>유료 시작한 친구</td><td className="num">{st.paid}명</td></tr>
            <tr><td>받은 크레딧</td><td className="num">{st.earned}</td></tr>
          </tbody>
        </table>
        <p className="sub small" style={{ marginTop: 8 }}>내 코드로 내가 다시 가입하거나 여러 계정을 만들면 보상을 거둬들일 수 있어요.</p>
      </div>
    </>
  );
}
