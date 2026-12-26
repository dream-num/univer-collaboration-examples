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
  let rollbackFailed = false;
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
    if (disconnected) throw disconnected;
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      rollbackFailed = true;
      // The manifest records only the message. Keep the failure that triggered rollback first.
      const original = error instanceof Error ? error.message : String(error);
      const detail = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
      throw new AggregateError([error, rollbackError], `${original}. Rollback failed: ${detail}`, { cause: error });
    }
    throw error;
  } finally {
    client.off("error", onError);
    client.release(rollbackFailed || Boolean(disconnected));
  }
}
