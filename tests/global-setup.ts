import { execFileSync } from "node:child_process";
import postgres from "postgres";

// 테스트 DB를 비우고 마이그레이션을 처음부터 적용한다.
export default async function () {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://sellerpick:sellerpick@localhost:5432/sellerpick_test";
  const sql = postgres(url, { onnotice: () => {} });
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await sql.end();
  execFileSync("node", ["scripts/migrate.mjs"], { env: { ...process.env, DATABASE_URL: url }, stdio: "inherit" });
}
