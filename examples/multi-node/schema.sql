-- Initial schema for the multi-node example.
-- PostgreSQL runs this once when it initializes an empty data directory
-- (mounted at /docker-entrypoint-initdb.d in compose.yaml). The services only
-- verify on startup that the schema is present and at the expected version;
-- they never create tables themselves.
-- In production, manage this file with your migration tool instead.

-- Collaboration tables. Matches the schema verified by
-- @univerjs-pro/collaboration-database-postgres-s3 (component 'core-s3', version 1),
-- where Sheet block payloads live in S3 and PostgreSQL keeps metadata and the block ledger.
CREATE SCHEMA IF NOT EXISTS collaboration;
CREATE TABLE IF NOT EXISTS collaboration.schema_versions (
  component TEXT PRIMARY KEY,
  version INTEGER NOT NULL CHECK (version >= 1)
);
CREATE TABLE IF NOT EXISTS collaboration.units (
  unit_id TEXT PRIMARY KEY,
  type INTEGER NOT NULL,
  head_revision INTEGER NOT NULL CHECK (head_revision >= 1),
  creator_id TEXT NOT NULL,
  created_at_ms BIGINT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  deleted_at_ms BIGINT,
  deleted_status TEXT CHECK (deleted_status IN ('soft', 'hard')),
  CHECK ((deleted_status IS NULL) = (deleted_at_ms IS NULL))
);
CREATE TABLE IF NOT EXISTS collaboration.snapshots (
  unit_id TEXT NOT NULL REFERENCES collaboration.units(unit_id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  payload BYTEA NOT NULL,
  block_ids TEXT[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (unit_id, revision)
);
CREATE TABLE IF NOT EXISTS collaboration.changesets (
  unit_id TEXT NOT NULL REFERENCES collaboration.units(unit_id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 2),
  base_revision INTEGER NOT NULL CHECK (base_revision >= 1),
  sid TEXT NOT NULL,
  req_id INTEGER NOT NULL CHECK (req_id >= 1),
  created_at_ms BIGINT NOT NULL,
  payload BYTEA NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (unit_id, revision),
  UNIQUE (unit_id, sid, req_id)
);
CREATE TABLE IF NOT EXISTS collaboration.sheet_blocks (
  unit_id TEXT NOT NULL REFERENCES collaboration.units(unit_id),
  block_id TEXT NOT NULL,
  unreferenced_at_ms BIGINT,
  PRIMARY KEY (unit_id, block_id)
);
CREATE INDEX IF NOT EXISTS sheet_blocks_unreferenced
  ON collaboration.sheet_blocks (unreferenced_at_ms)
  WHERE unreferenced_at_ms IS NOT NULL;
INSERT INTO collaboration.schema_versions (component, version)
VALUES ('core-s3', 1)
ON CONFLICT (component) DO NOTHING;

-- File metadata table. Matches the schema verified by
-- @univerjs-pro/collaboration-file-database-postgres (component 'file', version 1).
CREATE TABLE IF NOT EXISTS collaboration.files (
  file_id TEXT COLLATE "C" PRIMARY KEY,
  name TEXT NOT NULL,
  size BIGINT NOT NULL,
  content_type TEXT NOT NULL,
  source INTEGER NOT NULL,
  assign TEXT NOT NULL,
  blob_key TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS files_source_created
  ON collaboration.files(source, created_at, file_id);
CREATE INDEX IF NOT EXISTS files_source_assign_created
  ON collaboration.files(source, assign, created_at, file_id);
CREATE INDEX IF NOT EXISTS files_blob_key
  ON collaboration.files(blob_key);
INSERT INTO collaboration.schema_versions (component, version)
VALUES ('file', 1)
ON CONFLICT (component) DO NOTHING;

-- Application-owned Exchange task table backing PostgresExchangeTaskStore (`IExchangeTaskStore`).
CREATE TABLE IF NOT EXISTS collaboration.exchange_tasks (
  task_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('import', 'export')),
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'done', 'failed')),
  created_at_ms BIGINT NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  lease_owner TEXT,
  lease_expires_at_ms BIGINT,
  result JSONB,
  error JSONB,
  expires_at_ms BIGINT
);
CREATE INDEX IF NOT EXISTS exchange_tasks_expires_at
  ON collaboration.exchange_tasks(expires_at_ms)
  WHERE expires_at_ms IS NOT NULL;
