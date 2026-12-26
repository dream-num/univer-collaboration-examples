// One read-only source transaction, one pure conversion and (unless dry-run) one target commit.
// The outer scheduler owns connections, selection, error reporting and the manifest.
import { UniverType } from "@univerjs/protocol";
import { fileRecord } from "../conversion/file-references.js";
import { convertUnit, type SnapshotRows, type UnitRows } from "../conversion/unit.js";
import type { SourceUnitRow } from "../conversion/rows.js";
import type { UniverserBlobStore } from "../s3.js";
import type { UniverserDatabase, UnitTablesReader } from "../source/universer-database.js";
import type { TargetStore } from "../target/target-store.js";

export interface UnitMigration {
  readonly database: UniverserDatabase;
  readonly blobs: UniverserBlobStore;
  readonly target?: TargetStore;
}

export async function migrateUnit(unitID: string, { database, blobs, target }: UnitMigration) {
  const plan = await database.readConsistently(async (tables) => {
    const unit = await tables.unit(unitID);
    if (unit.purgeStatus) throw new Error("Universer purge in progress. Finish the purge before migration");
    const rows = await readRows(tables, unit);
    const fileIDs = new Set([...rows.resources, ...rows.blocks].map((row) => row.fileID).filter(Boolean));
    const bodies = new Map<string, Uint8Array>();
    for (const file of await tables.files([...fileIDs])) {
      bodies.set(file.fileID, await blobs.read(file.objectKey, file.size));
    }
    // Referenced file IDs can be embedded in the external resource bodies we just fetched.
    const { fileIDs: references, ...converted } = convertUnit(rows, bodies);
    const files = await tables.files(references);
    const found = new Set(files.map((file) => file.fileID));
    const missing = references.filter((id) => !found.has(id));
    if (missing.length) throw new Error(`Missing referenced files: ${missing.join(", ")}`);
    const records = files.map(fileRecord);
    await tables.assertExclusiveObjects(files);
    for (const file of files) await blobs.check(file.objectKey, file.size);
    return { ...converted, files: records };
  });

  if (target) await target.insert(plan);
  return {
    unitID,
    status: target ? ("migrated" as const) : ("checked" as const),
    type: plan.record.type,
    head: plan.record.headRevision,
    softDeleted: plan.deletedAtMs !== null,
    snapshots: plan.snapshots.length,
    changesets: plan.changesets.length,
    blocks: plan.blocks.length,
    comments: plan.comments.length,
    files: plan.files.length,
  };
}

async function readRows(tables: UnitTablesReader, unit: SourceUnitRow): Promise<UnitRows> {
  const { unitID, type } = unit;
  const snapshots: SnapshotRows[] = [];
  const blocks = new Set<string>();
  // Universer stores Base in the workbook tables. The other types each have a metadata table.
  if (type === UniverType.UNIVER_SHEET || type === UniverType.UNIVER_BASE) {
    for (const row of await tables.workbookSnapshots(unitID)) {
      const worksheets = await tables.worksheets(unitID, row.snapshotID, row.sheetOrder);
      snapshots.push({ row, worksheets });
      for (const ids of Object.values(row.blockIDsBySheet)) for (const id of ids) blocks.add(id);
    }
  } else {
    for (const row of await tables.metaSnapshots(unitID, type)) snapshots.push({ row, worksheets: [] });
  }
  const resources = new Set(snapshots.flatMap(({ row }) => row.resourceIDs));
  return {
    unit,
    snapshots,
    resources: await tables.resources([...resources]),
    blocks: await tables.blocks([...blocks]),
    changesets: await tables.changesets(unitID, 1),
    comments: await tables.comments(unitID),
  };
}
