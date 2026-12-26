// The complete write set for one Unit. Only the target layer translates it to SQL and S3.
import type { ChangesetRecord, UnitRecord } from "@univerjs-pro/collaboration-service";
import type { FileRecord } from "@univerjs-pro/collaboration-file-service";
import type { ISheetBlock, ISnapshot } from "@univerjs/protocol";

export interface UnitPlan {
  readonly record: UnitRecord;
  readonly deletedAtMs: number | null;
  readonly snapshots: readonly ISnapshot[];
  readonly blocks: readonly ISheetBlock[];
  readonly changesets: readonly { record: ChangesetRecord; createdAtMs: number }[];
  readonly comments: readonly Comment[];
  readonly files: readonly FileRecord[];
}

// Universer has no directed replies, attachment list or reactions.
export interface Comment {
  readonly threadID: string;
  readonly replyID: string;
  readonly authorUserID: string;
  readonly content: string;
  readonly mentions: readonly string[];
  readonly solved: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}
