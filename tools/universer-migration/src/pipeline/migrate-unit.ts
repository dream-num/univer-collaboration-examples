// Migrates one Unit. The steps run in this order, each in its own method:
//   1. Read       – rebuild every snapshot, block and changeset from Universer.
//   2. Prepare    – look at the target; a Unit that exists is resumed from its head.
//   3. Create     – create the Unit with its revision 1 snapshot.
//   4. Changesets – append the missing revisions with their original times.
//   5. Snapshots  – store the remaining snapshots.
//   6. Verify     – always verify written storage through the SDK adapter; optionally replay to head
//                   when `--verify-replay` is enabled.
//   7. Deleted state – sync the Universer trash state to the SDK trash.
//   8. Comments and files.
// Re-running is safe: every step only writes what the target does not have yet.
import type { UnitMetadata } from "@univerjs-pro/collaboration-service";
import type { SourceUnit, SourceUnitRow, UnitResult } from "../model.js";
import type { UnitReader } from "../source/unit-reader.js";
import type { TargetStore, TargetUnitState } from "../target/target-store.js";
import type { MigrationVerifier } from "../verify/verifier.js";

export interface UnitMigratorOptions {
  readonly reader: UnitReader;
  /** Absent in a dry run. */
  readonly target?: TargetStore;
  /** Absent in a dry run. */
  readonly verifier?: MigrationVerifier;
  readonly defaultCreatorID: string;
}

interface WriteCounts {
  snapshots: number;
  changesets: number;
  blocks: number;
  comments: number;
  files: number;
}

export class UnitMigrator {
  constructor(private readonly _options: UnitMigratorOptions) {}

  async migrate(unit: SourceUnitRow): Promise<UnitResult> {
    const startedAt = Date.now();
    const base = { unitID: unit.unitID, type: unit.type };
    if (unit.purgeStatus) {
      return { ...base, status: "skipped", reason: "Universer is permanently deleting this unit" };
    }
    try {
      const source = await this._options.reader.read(unit);
      const { target, verifier } = this._options;
      if (!target) {
        return { ...base, status: "checked", ...sourceCounts(source), durationMs: Date.now() - startedAt };
      }
      const state = await this._prepare(target, source);
      const counts: WriteCounts = { snapshots: 0, changesets: 0, blocks: 0, comments: 0, files: 0 };
      const metadata = unitMetadata(unit);
      const needsCoreWrite =
        !state ||
        source.headRevision > state.headRevision ||
        source.snapshots.some((snapshot) => snapshot.snapshot.rev > state.snapshotRevision);
      const replayEnabled = verifier?.replayEnabled ?? false;
      const needsReplayVerify = replayEnabled && (needsCoreWrite || state?.verifiedHead !== source.headRevision);
      const targetSoftDeleted = state?.deletedStatus === "soft";
      const sourceSoftDeleted = unit.deletedAtMs !== null;
      const softDeletedChanged =
        state !== null && (targetSoftDeleted !== sourceSoftDeleted || state.deletedAtMs !== unit.deletedAtMs);

      let verified: boolean | undefined;
      if (needsCoreWrite || needsReplayVerify) {
        let reactivated = false;
        let completed = false;
        try {
          if (targetSoftDeleted) {
            await target.setSoftDeleted(unit.unitID, null);
            reactivated = true;
          }
          if (needsCoreWrite) {
            const previousHead = state ? state.headRevision : 1;
            const head = state ? state.headRevision : await this._create(target, source, metadata, counts);
            await this._appendChangesets(target, source, head, metadata, counts);
            const savedSnapshotRevisions = await this._saveSnapshots(target, source, state?.snapshotRevision ?? 1, counts);
            const verifiedSnapshotRevisions = state ? savedSnapshotRevisions : [1, ...savedSnapshotRevisions];
            await verifier?.verifyStorage({
              unitID: unit.unitID,
              expectedType: unit.type,
              expectedHead: source.headRevision,
              changesetsFrom: previousHead,
              snapshotRevisions: verifiedSnapshotRevisions,
            });
          }
          if (needsReplayVerify && verifier) {
            await verifier.verifyReplay(unit.unitID, source.headRevision);
            await target.markReplayVerified(unit.unitID, source.headRevision);
            verified = true;
          }
          if (sourceSoftDeleted) {
            await target.setSoftDeleted(unit.unitID, unit.deletedAtMs);
          }
          completed = true;
        } finally {
          if (!completed && reactivated && state) {
            await target.setSoftDeleted(unit.unitID, state.deletedAtMs).catch(() => undefined);
          }
        }
      } else {
        if (replayEnabled && state?.verifiedHead === source.headRevision) {
          verified = true;
        }
        if (softDeletedChanged) {
          await target.setSoftDeleted(unit.unitID, unit.deletedAtMs);
        }
      }

      counts.comments = await target.insertComments(unit.unitID, source.comments);
      counts.files = await target.registerFiles(source.files);

      const updated =
        counts.changesets > 0 ||
        counts.snapshots > 0 ||
        counts.comments > 0 ||
        counts.files > 0 ||
        softDeletedChanged;
      return {
        ...base,
        status: !state ? "migrated" : updated ? "resumed" : "up-to-date",
        softDeleted: sourceSoftDeleted,
        sourceHead: source.headRevision,
        targetHead: source.headRevision,
        ...counts,
        ...(source.missingFileIDs.length ? { missingFiles: source.missingFileIDs } : {}),
        ...(verified === undefined ? {} : { verified }),
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      return { ...base, status: "failed", error: errorMessage(error), durationMs: Date.now() - startedAt };
    }
  }

  /** Step 2. Checks that an existing target Unit can safely receive missing revisions. */
  private async _prepare(target: TargetStore, source: SourceUnit): Promise<TargetUnitState | null> {
    const state = await target.getUnitState(source.unit.unitID);
    if (!state) return null;
    if (state.deletedStatus === "hard") throw new Error("The unit is permanently deleted in the target");
    if (state.headRevision > source.headRevision) {
      throw new Error(`Target head ${state.headRevision} is ahead of the source head ${source.headRevision}`);
    }
    return state;
  }

  /** Step 3. Returns the new head, which is revision 1. */
  private async _create(
    target: TargetStore,
    source: SourceUnit,
    metadata: UnitMetadata,
    counts: WriteCounts,
  ): Promise<number> {
    const first = source.snapshots[0];
    if (!first) throw new Error("Unit has no snapshot");
    const creatorID = source.unit.creator || this._options.defaultCreatorID;
    await target.createUnit(source.unit, creatorID, metadata, first.snapshot, first.sheetBlocks);
    counts.snapshots += 1;
    counts.blocks += first.sheetBlocks.length;
    return 1;
  }

  /** Step 4. */
  private async _appendChangesets(
    target: TargetStore,
    source: SourceUnit,
    head: number,
    metadata: UnitMetadata,
    counts: WriteCounts,
  ): Promise<void> {
    const missing = source.changesets.filter((changeset) => changeset.record.revision > head);
    await target.appendChangesets(source.unit.unitID, head, missing, metadata);
    counts.changesets = missing.length;
  }

  /** Step 5. Returns the snapshot revisions written in this run. */
  private async _saveSnapshots(
    target: TargetStore,
    source: SourceUnit,
    storedThrough: number,
    counts: WriteCounts,
  ): Promise<number[]> {
    const saved: number[] = [];
    for (const { snapshot, sheetBlocks } of source.snapshots) {
      if (snapshot.rev <= storedThrough) continue;
      await target.saveSnapshot(snapshot, sheetBlocks);
      counts.snapshots += 1;
      counts.blocks += sheetBlocks.length;
      saved.push(snapshot.rev);
    }
    return saved;
  }
}

/** Universer fields with no SDK column are kept in the Unit metadata. */
function unitMetadata(unit: SourceUnitRow): UnitMetadata {
  return {
    migratedFrom: {
      system: "universer",
      name: unit.name,
      creator: unit.creator,
      customerIdempotencyKey: unit.customerIdempotencyKey,
      customerMetaData: unit.customerMetaData,
    },
  };
}

function sourceCounts(source: SourceUnit): Partial<UnitResult> {
  return {
    sourceHead: source.headRevision,
    snapshots: source.snapshots.length,
    changesets: source.changesets.length,
    blocks: new Set(source.snapshots.flatMap((snapshot) => snapshot.sheetBlocks.map((block) => block.id))).size,
    comments: source.comments.length,
    files: source.files.length,
    softDeleted: source.unit.deletedAtMs !== null,
    ...(source.missingFileIDs.length ? { missingFiles: source.missingFileIDs } : {}),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
