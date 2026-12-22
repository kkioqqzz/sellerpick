// db/migrations/*.sql 을 순서대로 한 번씩 적용한다.
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL, { onnotice: () => {} });
await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz default now())`;
const dir = path.resolve("db/migrations");
for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
  const [done] = await sql`select 1 from schema_migrations where name = ${name}`;
  if (done) continue;
  await sql.begin(async (tx) => {
    await tx.unsafe(fs.readFileSync(path.join(dir, name), "utf8"));
    await tx`insert into schema_migrations (name) values (${name})`;
  });
  console.log("applied", name);
}
await sql.end();
