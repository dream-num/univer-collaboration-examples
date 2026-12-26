import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { inTransaction } from "../src/transaction.js";

it("reports the original failure first and discards the connection if rollback also fails", async () => {
  const failure = new Error("Block read failed");
  const rollback = new Error("Connection lost");
  const client = Object.assign(new EventEmitter(), {
    query: vi.fn(async (sql: string) => {
      if (sql === "ROLLBACK") throw rollback;
    }),
    release: vi.fn(),
  });
  const pool = { connect: async () => client } as unknown as Pool;
  const result = inTransaction(pool, "BEGIN", async () => {
    throw failure;
  });

  // The batch manifest records only error.message.
  await expect(result).rejects.toMatchObject({
    message: "Block read failed. Rollback failed: Connection lost",
    cause: failure,
    errors: [failure, rollback],
  });
  expect(client.release).toHaveBeenCalledWith(true);
  expect(client.listenerCount("error")).toBe(0);
});
