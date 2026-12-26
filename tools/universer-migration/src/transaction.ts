import type { Pool, PoolClient } from "pg";

// S3 I/O leaves the transaction idle between queries. A disconnect then arrives as a
// Client error event, outside the query promise. Keep the original error and discard the client.
export async function inTransaction<T>(
  pool: Pool,
  begin: "BEGIN" | "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
  run: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let disconnected: Error | undefined;
  function onError(error: Error) {
    disconnected ??= error;
  }
  client.on("error", onError);
  try {
    await client.query(begin);
    const result = await run(client);
    if (disconnected) throw disconnected;
    await client.query("COMMIT");
    return result;
  } catch (error) {
    if (!disconnected) await client.query("ROLLBACK").catch(onError);
    throw disconnected ?? error;
  } finally {
    client.off("error", onError);
    client.release(Boolean(disconnected));
  }
}
