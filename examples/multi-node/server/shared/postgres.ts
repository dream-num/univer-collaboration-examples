import { Pool } from "pg";

export type RequiredTable =
  | "collaboration.units"
  | "collaboration.files"
  | "collaboration.exchange_tasks";

/**
 * Creates a PostgreSQL connection pool and fails fast if the tables required by
 * this process have not been provisioned from `schema.sql`.
 */
export async function createPostgresPool(
  label: string,
  requiredTables: readonly RequiredTable[],
): Promise<Pool> {
  const databaseURL = process.env.DATABASE_URL ?? "postgres://univer:univer@127.0.0.1:5432/collaboration";
  const pool = new Pool({ connectionString: databaseURL });
  pool.on("error", (error) => console.error(`[${label}] postgres idle connection error: ${error.message}`));

  const { rows } = await pool.query<{ missing: string | null }>(
    `SELECT t AS missing FROM unnest($1::text[]) AS t WHERE to_regclass(t) IS NULL`,
    [requiredTables],
  );
  if (rows.length > 0) {
    const missing = rows.map((row) => row.missing).join(", ");
    await pool.end();
    throw new Error(`Database schema is missing required table(s): ${missing}. Apply examples/multi-node/schema.sql first.`);
  }

  return pool;
}
