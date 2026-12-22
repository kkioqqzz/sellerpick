import { MallError, mallFetch, type MallAdapter } from "./mall-base";

// 오너클랜 공식 판매사 API(GraphQL, 판매사 매뉴얼 0.11). 결제는 오너클랜 적립금에서 빠진다.
// 토큰을 새로 받을 때마다 아이디·비밀번호를 요구해서 암호화해 저장한다. 실제 계정으로는 아직 확인 전이다.

type Creds = { id: string; pw: string; token?: string };
const env = () => (process.env.OWNERCLAN_SANDBOX ? "-sandbox" : ""); // 돈이 안 나가는 시험용 서버

async function login({ id, pw }: Creds): Promise<string> {
  let r: Response;
  try {
    r = await fetch(`https://auth${env()}.ownerclan.com/auth`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ service: "ownerclan", userType: "seller", username: id, password: pw }),
    });
  } catch { throw new MallError("오너클랜에 연결하지 못했어요"); }
  const text = await r.text();
  // 응답이 토큰 글자 그대로인지 JSON 인지 매뉴얼에 없어 JWT 모양을 찾는다.
  const token = r.ok ? /[\w-]+\.[\w-]+\.[\w-]+/.exec(text)?.[0] : null;
  if (!token) throw new MallError(`오너클랜 로그인이 안 됐어요. 판매사 아이디와 비밀번호를 확인해 주세요 (${r.status})`);
  return token;
}

async function gql(c: Creds, query: string, variables: object): Promise<any> {
  const { status, j } = await mallFetch("오너클랜", `https://api${env()}.ownerclan.com/v1/graphql`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.token}` }, body: JSON.stringify({ query, variables }),
  });
  if (j.errors?.length) throw new MallError(`오너클랜: ${String(j.errors[0].message).slice(0, 200)}`, status >= 500);
  if (status >= 400 || !j.data) throw new MallError(`오너클랜이 답하지 않았어요 (${status})`, true);
  return j.data;
}

export const ownerclan: MallAdapter<Creds> = {
  async connect({ id, pw }) {
    if (!id || !pw) throw new Error("오너클랜 판매사 아이디와 비밀번호를 넣어 주세요");
    await login({ id, pw });
    return { id, pw };
  },

  open: async ({ id, pw }) => ({ id, pw, token: await login({ id, pw }) }),

  /** 예상 금액을 먼저 받고, 그 금액 그대로일 때만 주문이 들어가게 한다. */
  async order(c, l, max) {
    if (!/^W[0-9A-Z]+$/i.test(l.code)) throw new MallError("상품에 오너클랜 상품코드(W로 시작)를 넣어 주세요");
    const r = l.recipient;
    const input = {
      recipient: { name: r.name, phoneNumber: r.phone, destinationAddress: { addr1: r.address, addr2: "", postalCode: r.postCode } },
      products: [{ quantity: l.qty, itemKey: l.code, optionAttributes: l.option.split("/").map((s) => s.trim()).filter(Boolean) }],
      note: l.orderNo, ...(r.memo && { ordererNote: r.memo }),
    };
    let sim: { itemAmounts: { amount: number; itemKey: string }[]; shippingAmount: number; extraShippingFeeExists: boolean }[];
    try {
      sim = (await gql(c, `mutation($input: OrderInput!) { simulateCreateOrder(input: $input) { itemAmounts { amount itemKey } shippingAmount extraShippingFeeExists } }`, { input })).simulateCreateOrder;
    } catch (e) { throw new MallError((e as Error).message); } // 여기까진 주문이 안 들어갔다
    if (!Array.isArray(sim) || sim.length !== 1) throw new MallError("오너클랜이 예상 금액을 주지 않았어요");
    const goods = sim[0].itemAmounts.reduce((s, x) => s + x.amount, 0), total = goods + sim[0].shippingAmount;
    if (max && goods > max.goods) throw new MallError(`오너클랜 상품값이 ${goods.toLocaleString()}원으로 저장한 공급가보다 비싸요`);
    if (max && total > max.total) throw new MallError(`배송비까지 ${total.toLocaleString()}원이라 건별 한도를 넘었어요`);
    const d = await gql(c, `mutation($input: OrderInput!, $sim: [CreateOrderSimulationResultInput!]!) { createOrder(input: $input, simulationResult: $sim) { key } }`, { input, sim });
    const o = Array.isArray(d.createOrder) ? d.createOrder[0] : d.createOrder;
    if (!o?.key) throw new MallError("오너클랜이 주문번호를 주지 않았어요", true);
    return String(o.key);
  },

  async track(c, no) {
    const { order } = await gql(c, `query { order(key: ${JSON.stringify(no)}) { status products { trackingNumber shippingCompanyName } } }`, {});
    if (!order) throw new MallError("오너클랜에서 주문을 찾지 못했어요");
    const p = order.products?.find((x: any) => x.trackingNumber);
    return { canceled: /^cancel/.test(order.status ?? ""), carrier: p?.shippingCompanyName ?? "", num: String(p?.trackingNumber ?? "").trim() };
  },
};
