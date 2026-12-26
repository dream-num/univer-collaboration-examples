// Universer 1.7.0 rows after PostgreSQL type decoding.
import type { UniverType } from "@univerjs/protocol";

/** One row of `universer.unit`. */
export interface SourceUnitRow {
  readonly unitID: string;
  readonly type: UniverType;
  readonly creator: string;
  readonly name: string;
  readonly createdAtMs: number;
  /** Set when the Unit is soft-deleted (in the trash). */
  readonly deletedAtMs: number | null;
  /** Non-empty while Universer is purging the Unit; such Units are not migrated. */
  readonly purgeStatus: string;
  readonly customerIdempotencyKey: string | null;
  readonly customerMetaData: string;
}

export interface WorkbookSnapshotRow {
  readonly revision: number;
  readonly snapshotID: string;
  readonly sheetOrder: readonly string[];
  readonly blockIDsBySheet: Readonly<Record<string, readonly string[]>>;
  readonly resourceIDs: readonly string[];
  readonly originalMeta: string;
}

export interface MetaSnapshotRow {
  readonly revision: number;
  readonly resourceIDs: readonly string[];
  readonly originalMeta: string;
}

export interface WorksheetRow {
  readonly sheetID: string;
  readonly type: number;
  readonly name: string;
  readonly rowCount: number;
  readonly columnCount: number;
  readonly originalMeta: string;
}

export interface ResourceRow {
  readonly fileID: string;
  readonly resourceID: string;
  readonly name: string;
  readonly data: string;
}

export interface BlockRow {
  readonly blockID: string;
  readonly startRow: number;
  readonly endRow: number;
  /** Inline cell data written by early Universer versions; `{}` when the block is in the bucket. */
  readonly rows: string;
  readonly fileID: string;
}

export interface ChangesetRow {
  readonly revision: number;
  readonly type: number;
  readonly userID: string;
  readonly mutations: unknown;
  readonly sid: string;
  readonly reqID: number;
  readonly createdAtMs: number;
}

export interface CommentRow {
  readonly threadID: string;
  readonly replyID: string;
  readonly userID: string;
  readonly content: string;
  readonly mention: unknown;
  readonly solved: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface FileRow {
  readonly fileID: string;
  readonly name: string;
  readonly size: number;
  readonly source: number;
  readonly assign: string;
  readonly objectKey: string;
  readonly createdAtMs: number;
}
