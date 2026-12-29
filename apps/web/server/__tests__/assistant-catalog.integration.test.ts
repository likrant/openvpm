import { it, expect } from "vitest";
import postgres from "postgres";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { SQL, getTableName } from "drizzle-orm";
import * as workspace from "../../../../packages/db/schema/assistant-workspace";

const dialect = new PgDialect();
const expression = (value: SQL) =>
  dialect.sqlToQuery(value).sql.replace(/"assistant_[a-z_]+"\./g, "");
function defaultSql(value: unknown) {
  if (value instanceof SQL) return expression(value);
  if (typeof value === "number") return String(value);
  return (
    "'" +
    (typeof value === "string" ? value : JSON.stringify(value)).replaceAll(
      "'",
      "''",
    ) +
    "'"
  );
}
// Let the same PostgreSQL parser normalize casts, CHECKs, IN lists and predicates.
it.skipIf(process.env.ASSISTANT_ARTIFACT_TEST !== "1")(
  "matches all seven Drizzle relations to the migrated catalog",
  async () => {
    const owner = postgres({
      host: "127.0.0.1",
      port: 64807,
      database: "artifacts_test",
      user: "postgres",
      password: process.env.POSTGRES_PASSWORD,
    });
    try {
      expect(Object.keys(workspace)).toHaveLength(7);
      await owner.begin(async (tx) => {
        for (const table of Object.values(workspace)) {
          const cfg = getTableConfig(table);
          const name = cfg.name,
            temp = "fixture_" + name;
          const parts = cfg.columns.map((c) =>
            [
              c.name,
              c.getSQLType(),
              c.notNull ? "not null" : "",
              c.primary ? "primary key" : "",
              c.default !== undefined ? "default " + defaultSql(c.default) : "",
            ].join(" "),
          );
          for (const check of cfg.checks)
            parts.push(
              "constraint " +
                check.name +
                " check (" +
                expression(check.value) +
                ")",
            );
          await tx.unsafe(
            "create temp table " +
              temp +
              " (" +
              parts.join(",") +
              ") on commit drop",
          );
          for (const { config: i } of cfg.indexes) {
            const keys = i.columns.map((k) => {
              if (!("name" in k) || !k.name || !k.indexConfig)
                throw Error("Expression index requires explicit coverage");
              return (
                k.name +
                " " +
                k.indexConfig.order +
                " nulls " +
                k.indexConfig.nulls
              );
            });
            await tx.unsafe(
              "create " +
                (i.unique ? "unique " : "") +
                "index " +
                i.name +
                " on " +
                temp +
                " using " +
                i.method +
                " (" +
                keys.join(",") +
                ")" +
                (i.where ? " where " + expression(i.where) : ""),
            );
          }
          async function catalog(rel: string) {
            const columns = await tx.unsafe(
              "select a.attname, format_type(a.atttypid,a.atttypmod) as type,a.attnotnull,pg_get_expr(d.adbin,d.adrelid) as def from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=$1::regclass and a.attnum>0 and not a.attisdropped order by a.attname",
              [rel],
            );
            const checks = await tx.unsafe(
              "select conname,pg_get_constraintdef(oid) as def from pg_constraint where conrelid=$1::regclass and contype='c' order by conname",
              [rel],
            );
            const indexes = await tx.unsafe(
              "select case when indisprimary then 'primary' else c.relname end as name,indisunique,indisvalid,split_part(pg_get_indexdef(indexrelid),' USING ',2) as def from pg_index join pg_class c on c.oid=indexrelid where indrelid=$1::regclass order by 1",
              [rel],
            );
            return {
              columns: [...columns],
              checks: [...checks],
              indexes: [...indexes],
            };
          }
          expect(await catalog(name), name).toEqual(await catalog(temp));
          const fks = await tx.unsafe(
            "select pg_get_constraintdef(oid) as def from pg_constraint where conrelid=$1::regclass and contype='f'",
            [name],
          );
          expect(
            fks.map((r) => r.def.replaceAll("public.", "")).sort(),
            name,
          ).toEqual(
            cfg.foreignKeys
              .map((f) => {
                const { columns, foreignTable, foreignColumns } = f.reference();
                return (
                  "FOREIGN KEY (" +
                  columns.map((c) => c.name).join(", ") +
                  ") REFERENCES " +
                  getTableName(foreignTable) +
                  "(" +
                  foreignColumns.map((c) => c.name).join(", ") +
                  ")"
                );
              })
              .sort(),
          );
          expect(
            await tx.unsafe(
              "select relrowsecurity from pg_class where oid=$1::regclass and exists(select from pg_policy where polrelid=pg_class.oid)",
              [name],
            ),
          ).toEqual([{ relrowsecurity: true }]);
        }
      });
    } finally {
      await owner.end();
    }
  },
);
