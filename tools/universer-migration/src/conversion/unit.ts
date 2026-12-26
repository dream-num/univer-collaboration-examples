// Universer v1.7.0 internal/biz/snapshot.go: constructSheet, constructDoc, constructSlide,
// constructBoard and constructPdf. All inputs here are values, including external object bodies.
import type { ISnapshot } from "@univerjs/protocol";
import { UniverType } from "@univerjs/protocol";
import type { Comment, UnitPlan } from "./plan.js";
import { collectFileIDs } from "./file-references.js";
import { assertContiguous, toChangesetRecord } from "./changeset-converter.js";
import type {
  BlockRow,
  ChangesetRow,
  CommentRow,
  MetaSnapshotRow,
  ResourceRow,
  SourceUnitRow,
  WorkbookSnapshotRow,
  WorksheetRow,
} from "./rows.js";
import {
  allBlockIDs,
  buildMetaSnapshot,
  buildPdfSnapshot,
  buildSheetBlock,
  buildWorkbookSnapshot,
  encodeJson,
} from "./snapshot-builder.js";

export interface SnapshotRows {
  readonly row: MetaSnapshotRow | WorkbookSnapshotRow;
  readonly worksheets: readonly WorksheetRow[];
}

export interface UnitRows {
  readonly unit: SourceUnitRow;
  readonly snapshots: readonly SnapshotRows[];
  readonly resources: readonly ResourceRow[];
  readonly blocks: readonly BlockRow[];
  readonly changesets: readonly ChangesetRow[];
  readonly comments: readonly CommentRow[];
}

function externalBody(bodies: ReadonlyMap<string, Uint8Array>, fileID: string, owner: string): Uint8Array {
  const body = bodies.get(fileID);
  if (!body) throw new Error(`${owner} references missing file ${fileID}`);
  return body;
}

export function convertUnit(
  rows: UnitRows,
  bodies: ReadonlyMap<string, Uint8Array>,
): Omit<UnitPlan, "files"> & { fileIDs: string[] } {
  const { unit } = rows;
  if (rows.snapshots[0]?.row.revision !== 1) throw new Error("Missing revision 1 snapshot");
  assertContiguous(rows.changesets, 2);
  const changesets = rows.changesets.map((row) => ({
    record: toChangesetRecord(unit.unitID, unit.type, row),
    createdAtMs: row.createdAtMs,
  }));
  const headRevision = 1 + changesets.length;
  // core-s3 v1 enforces UNIQUE(unit_id, sid, req_id). Catch collisions in dry runs too.
  const requests = new Set<string>();
  for (const { record } of changesets) {
    const key = JSON.stringify([record.sid, record.reqId]);
    if (requests.has(key)) throw new Error(`Duplicate submission at revision ${record.revision}`);
    requests.add(key);
  }

  // ResourceBizImpl.MGetResource and SheetBlockBizImpl.MGetSheetBlock branch on file_id,
  // never on the data size or the success of the file lookup.
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const resources = rows.resources.map((row) => ({
    ...row,
    data: row.fileID ? decoder.decode(externalBody(bodies, row.fileID, `Resource ${row.resourceID}`)) : row.data,
  }));
  const blocks = rows.blocks.map((row) => {
    const data = row.fileID ? externalBody(bodies, row.fileID, `Block ${row.blockID}`) : encodeJson(row.rows);
    return buildSheetBlock(row.blockID, row.startRow, row.endRow, data);
  });
  const available = new Set(blocks.map((block) => block.id));

  const snapshots = rows.snapshots.map(({ row, worksheets }) => {
    if (row.revision > headRevision) throw new Error(`Snapshot ${row.revision} exceeds changeset head ${headRevision}`);
    let snapshot: ISnapshot;
    if ("snapshotID" in row) snapshot = buildWorkbookSnapshot(unit, row, worksheets, resources);
    else if (unit.type === UniverType.UNIVER_PDF) snapshot = buildPdfSnapshot(unit, row);
    else snapshot = buildMetaSnapshot(unit, row, resources);
    for (const id of allBlockIDs(snapshot)) {
      if (!available.has(id)) throw new Error(`Snapshot ${snapshot.rev} references missing block ${id}`);
    }
    return snapshot;
  });

  const { name, creator, customerIdempotencyKey, customerMetaData } = unit;
  return {
    record: {
      unitID: unit.unitID,
      type: unit.type,
      headRevision,
      // The SDK requires a creator. Preserve the original empty value in metadata.
      creatorID: creator || "universer-migration",
      createdAt: unit.createdAtMs,
      metadata: { migratedFrom: { system: "universer", name, creator, customerIdempotencyKey, customerMetaData } },
    },
    deletedAtMs: unit.deletedAtMs,
    snapshots,
    blocks,
    changesets,
    comments: convertComments(rows.comments),
    fileIDs: collectFileIDs(
      snapshots,
      changesets.map(({ record }) => record),
    ),
  };
}

// Universer v1.7.0 internal/biz/comment.go identifies the root by thread_id = reply_id.
// SDK comment v2 stores the root's solved state on every reply.
function convertComments(rows: readonly CommentRow[]): Comment[] {
  const roots = new Map(rows.filter((row) => row.replyID === row.threadID).map((row) => [row.threadID, row.solved]));
  return rows.map((row) => {
    const solved = roots.get(row.threadID);
    if (solved === undefined) throw new Error(`Comment ${row.replyID} has no root ${row.threadID}`);
    const mentions = Array.isArray(row.mention)
      ? row.mention.map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
      : [];
    return {
      threadID: row.threadID,
      replyID: row.replyID,
      authorUserID: row.userID,
      content: row.content,
      mentions,
      solved,
      createdAtMs: row.createdAtMs,
      updatedAtMs: row.updatedAtMs,
    };
  });
}
