import postgres from "postgres";

const g = globalThis as unknown as { __sql?: postgres.Sql };
export const sql = (g.__sql ??= postgres(process.env.DATABASE_URL!, { onnotice: () => {} }));

export type Tx = postgres.TransactionSql;

/**
 * 셀러 한 명의 데이터만 보이는 트랜잭션. 앱 권한(sellerpick_app)으로 내려가서
 * RLS가 항상 적용되므로, 쿼리에 seller_id 조건을 빠뜨려도 다른 셀러 행은 보이지 않는다.
 */
export function withSeller<T>(sellerId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`set local role sellerpick_app`;
    await tx`select set_config('app.seller_id', ${sellerId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}
