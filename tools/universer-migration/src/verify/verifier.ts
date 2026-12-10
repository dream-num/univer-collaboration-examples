// Two-tier verification of migrated Units against the target adapter:
//   1. Storage verification (always run after writes): reads back the Unit record, newly written
//      changesets, newly written snapshots and their S3 Sheet blocks through the SDK adapter.
//   2. Replay verification (opt-in via `--verify-replay`): loads the latest snapshot and trailing
//      changesets into an in-process `UnitSnapshotMaterializer` and replays to head, serialized so
//      large workbooks never replay concurrently and spike memory.
import { UnitSnapshotMaterializer } from "@univerjs-pro/collaboration-service";
import type { DatabaseContext, IDatabaseAdapter } from "@univerjs-pro/collaboration-service";
import type { ISheetBlock, ISnapshot, UniverType } from "@univerjs/protocol";
import { mapWithLimit } from "../concurrency.js";

const BLOCK_VERIFY_CONCURRENCY = 8;

export interface StorageVerifyInput {
  readonly unitID: string;
  readonly expectedType: UniverType;
  readonly expectedHead: number;
  /** Revisions greater than `changesetsFrom` were written in this run and are read back. */
  readonly changesetsFrom: number;
  /** Snapshot revisions written in this run whose payloads and S3 blocks are read back. */
  readonly snapshotRevisions: readonly number[];
}

export interface ReplayResult {
  /** Revision of the snapshot the replay started from. */
  readonly fromRevision: number;
  readonly headRevision: number;
}

export class MigrationVerifier {
  private readonly _materializer: UnitSnapshotMaterializer | undefined;
  private _replayQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly _target: IDatabaseAdapter,
    readonly replayEnabled: boolean,
  ) {
    // In-process: a one-off command needs no Worker threads, and the CLI then depends on no build output.
    if (replayEnabled) {
      this._materializer = new UnitSnapshotMaterializer({ execution: { mode: "in-process" } });
    }
  }

  /**
   * Tier 1: verifies that everything written for this Unit can be read back and decoded through
   * the official SDK adapter, including historical snapshots, changesets and S3 Sheet blocks.
   */
  async verifyStorage(input: StorageVerifyInput): Promise<void> {
    const ctx = verifyContext(input.unitID);
    const unit = await this._target.getUnit(ctx, input.unitID);
    if (!unit) throw new Error("Unit is not readable in the target");
    if (unit.type !== input.expectedType) {
      throw new Error(`Target unit type is ${unit.type}, expected ${input.expectedType}`);
    }
    if (unit.headRevision !== input.expectedHead) {
      throw new Error(`Target head is ${unit.headRevision}, source head is ${input.expectedHead}`);
    }

    if (input.expectedHead > input.changesetsFrom) {
      const changesets = await this._target.getChangesets(ctx, input.unitID, { from: input.changesetsFrom });
      if (!changesets) throw new Error("Target changesets are not readable");
      const expectedCount = input.expectedHead - input.changesetsFrom;
      if (changesets.length !== expectedCount) {
        throw new Error(`Target returned ${changesets.length} changesets after rev ${input.changesetsFrom}, expected ${expectedCount}`);
      }
      for (const [index, changeset] of changesets.entries()) {
        const expectedRev = input.changesetsFrom + 1 + index;
        if (changeset.revision !== expectedRev) {
          throw new Error(`Target changeset at offset ${index} has revision ${changeset.revision}, expected ${expectedRev}`);
        }
      }
    }

    const verifiedBlocks = new Set<string>();
    for (const revision of input.snapshotRevisions) {
      const snapshot = await this._target.getSnapshot(ctx, input.unitID, { revision });
      if (!snapshot || snapshot.rev !== revision) {
        throw new Error(`Target is missing snapshot at revision ${revision}`);
      }
      const blockIDs = snapshotBlockIDs(snapshot).filter((id) => !verifiedBlocks.has(id));
      await mapWithLimit(blockIDs, BLOCK_VERIFY_CONCURRENCY, async (blockID) => {
        const block = await this._target.getSheetBlock(ctx, input.unitID, blockID);
        if (!block) throw new Error(`Target is missing block ${blockID}`);
        if (block.id !== blockID) {
          throw new Error(`Target block ${blockID} decoded with mismatched id ${block.id}`);
        }
      });
      for (const blockID of blockIDs) verifiedBlocks.add(blockID);
    }

    const latestSnapshot = await this._target.getSnapshot(ctx, input.unitID);
    if (!latestSnapshot) throw new Error("Target has no snapshot");
    if (latestSnapshot.rev > input.expectedHead) {
      throw new Error(`Target latest snapshot rev ${latestSnapshot.rev} is ahead of head ${input.expectedHead}`);
    }
  }

  /**
   * Tier 2: replays the latest snapshot and trailing changesets to head with the SDK runtime.
   * Serialized across Units so concurrent I/O workers never materialize multiple large workbooks at once.
   */
  verifyReplay(unitID: string, expectedHead: number): Promise<ReplayResult> {
    if (!this._materializer) {
      return Promise.reject(new Error("Replay verification is not enabled"));
    }
    const materializer = this._materializer;
    return this._enqueueReplay(async () => {
      const ctx = verifyContext(unitID);
      const unit = await this._target.getUnit(ctx, unitID);
      if (!unit) throw new Error("Unit is not readable in the target");
      if (unit.headRevision !== expectedHead) {
        throw new Error(`Target head is ${unit.headRevision}, source head is ${expectedHead}`);
      }
      const snapshot = await this._target.getSnapshot(ctx, unitID);
      if (!snapshot) throw new Error("Target has no snapshot");
      const changesets = (await this._target.getChangesets(ctx, unitID, { from: snapshot.rev })) ?? [];
      const blockIDs = snapshotBlockIDs(snapshot);
      const sheetBlocks: ISheetBlock[] = await mapWithLimit(blockIDs, BLOCK_VERIFY_CONCURRENCY, async (blockID) => {
        const block = await this._target.getSheetBlock(ctx, unitID, blockID);
        if (!block) throw new Error(`Target is missing block ${blockID}`);
        return block;
      });
      const result = await materializer.materializeSnapshot({
        snapshot,
        sheetBlocks,
        changesets,
        targetRevision: expectedHead,
      });
      if (result.snapshot.rev !== expectedHead) {
        throw new Error(`Replay reached ${result.snapshot.rev}, expected ${expectedHead}`);
      }
      return { fromRevision: snapshot.rev, headRevision: result.snapshot.rev };
    });
  }

  async dispose(): Promise<void> {
    await this._materializer?.dispose();
  }

  private _enqueueReplay<T>(work: () => Promise<T>): Promise<T> {
    const run = this._replayQueue.then(work, work);
    this._replayQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

function verifyContext(unitID: string): DatabaseContext {
  return {
    userID: "universer-migration",
    customData: Object.create(null) as Record<string, unknown>,
    request: { unitID },
  };
}

function snapshotBlockIDs(snapshot: ISnapshot): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const meta of Object.values(snapshot.workbook?.blockMeta ?? {})) {
    for (const blockID of meta.blocks) {
      if (!seen.has(blockID)) {
        seen.add(blockID);
        ids.push(blockID);
      }
    }
  }
  return ids;
}
