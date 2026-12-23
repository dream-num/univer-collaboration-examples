import type {
  ClaimExchangeTaskInput,
  CompleteExchangeTaskInput,
  ExchangeTaskError,
  ExchangeTaskKind,
  ExchangeTaskRecord,
  ExchangeTaskStatus,
  ExportTaskResult,
  FailExchangeTaskInput,
  IExchangeTaskStore,
  ImportTaskResult,
  RenewExchangeTaskLeaseInput,
} from "@univerjs-pro/collaboration-exchange-service";
import type { Pool } from "pg";

interface ExchangeTaskRow {
  task_id: string;
  kind: ExchangeTaskKind;
  user_id: string;
  status: ExchangeTaskStatus;
  created_at_ms: string;
  updated_at_ms: string;
  lease_owner: string | null;
  lease_expires_at_ms: string | null;
  result: ImportTaskResult | ExportTaskResult | null;
  error: ExchangeTaskError | null;
  expires_at_ms: string | null;
}

const SELECT_TASK_SQL = `
  SELECT
    task_id,
    kind,
    user_id,
    status,
    created_at_ms,
    updated_at_ms,
    lease_owner,
    lease_expires_at_ms,
    result,
    error,
    expires_at_ms
  FROM collaboration.exchange_tasks
  WHERE task_id = $1
`;

/**
 * Reference PostgreSQL implementation of `IExchangeTaskStore` enforcing atomic compare-and-swap
 * transitions across multiple Exchange Service nodes and independent Exchange Workers.
 */
export class PostgresExchangeTaskStore implements IExchangeTaskStore {
  constructor(private readonly pool: Pool) {}

  async create(record: ExchangeTaskRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO collaboration.exchange_tasks (
        task_id, kind, user_id, status, created_at_ms, updated_at_ms,
        lease_owner, lease_expires_at_ms, result, error, expires_at_ms
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11)`,
      [
        record.taskID,
        record.kind,
        record.userID,
        record.status,
        record.createdAt,
        record.updatedAt,
        record.lease?.owner ?? null,
        record.lease?.expiresAt ?? null,
        record.result ? JSON.stringify(record.result) : null,
        record.error ? JSON.stringify(record.error) : null,
        record.expiresAt ?? null,
      ],
    );
  }

  async get(taskID: string): Promise<ExchangeTaskRecord | null> {
    const { rows } = await this.pool.query<ExchangeTaskRow>(SELECT_TASK_SQL, [taskID]);
    const row = rows[0];
    if (!row) return null;
    const expiresAt = row.expires_at_ms === null ? undefined : Number(row.expires_at_ms);
    if (expiresAt !== undefined && expiresAt <= Date.now()) {
      return null;
    }
    return {
      taskID: row.task_id,
      kind: row.kind,
      userID: row.user_id,
      status: row.status,
      createdAt: Number(row.created_at_ms),
      updatedAt: Number(row.updated_at_ms),
      ...(row.lease_owner !== null && row.lease_expires_at_ms !== null
        ? { lease: { owner: row.lease_owner, expiresAt: Number(row.lease_expires_at_ms) } }
        : {}),
      ...(row.result !== null ? { result: row.result } : {}),
      ...(row.error !== null ? { error: row.error } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    };
  }

  async claim(input: ClaimExchangeTaskInput): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE collaboration.exchange_tasks
       SET status = 'running',
           updated_at_ms = $3,
           lease_owner = $2,
           lease_expires_at_ms = $4
       WHERE task_id = $1 AND status = 'pending'`,
      [input.taskID, input.owner, input.now, input.leaseExpiresAt],
    );
    return result.rowCount === 1;
  }

  async renewLease(input: RenewExchangeTaskLeaseInput): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE collaboration.exchange_tasks
       SET updated_at_ms = $3,
           lease_expires_at_ms = $4
       WHERE task_id = $1
         AND status = 'running'
         AND lease_owner = $2
         AND lease_expires_at_ms > $3`,
      [input.taskID, input.owner, input.now, input.leaseExpiresAt],
    );
    return result.rowCount === 1;
  }

  async complete(input: CompleteExchangeTaskInput): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE collaboration.exchange_tasks
       SET status = 'done',
           updated_at_ms = $3,
           lease_owner = NULL,
           lease_expires_at_ms = NULL,
           result = $4::jsonb,
           error = NULL,
           expires_at_ms = $5
       WHERE task_id = $1
         AND status = 'running'
         AND lease_owner = $2`,
      [input.taskID, input.owner, input.now, JSON.stringify(input.result), input.expiresAt],
    );
    return result.rowCount === 1;
  }

  async fail(input: FailExchangeTaskInput): Promise<boolean> {
    if (input.expectedOwner === undefined) {
      const result = await this.pool.query(
        `UPDATE collaboration.exchange_tasks
         SET status = 'failed',
             updated_at_ms = $2,
             lease_owner = NULL,
             lease_expires_at_ms = NULL,
             result = NULL,
             error = $3::jsonb,
             expires_at_ms = $4
         WHERE task_id = $1 AND status = 'pending'`,
        [input.taskID, input.now, JSON.stringify(input.error), input.expiresAt],
      );
      return result.rowCount === 1;
    }

    const expiryGuard = input.onlyIfLeaseExpired ? "AND lease_expires_at_ms <= $2" : "";
    const result = await this.pool.query(
      `UPDATE collaboration.exchange_tasks
       SET status = 'failed',
           updated_at_ms = $2,
           lease_owner = NULL,
           lease_expires_at_ms = NULL,
           result = NULL,
           error = $3::jsonb,
           expires_at_ms = $4
       WHERE task_id = $1
         AND status = 'running'
         AND lease_owner = $5
         ${expiryGuard}`,
      [input.taskID, input.now, JSON.stringify(input.error), input.expiresAt, input.expectedOwner],
    );
    return result.rowCount === 1;
  }
}
