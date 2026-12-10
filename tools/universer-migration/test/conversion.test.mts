// Unit tests for conversion rules, block ID prefixing, S3 config, verification and idempotency.
import type { IDatabaseAdapter } from "@univerjs-pro/collaboration-service";
import { UniverType } from "@univerjs/protocol";
import { describe, expect, it, vi } from "vitest";
import { parseBooleanEnv, validateConfig, type MigrationConfig } from "../src/config.js";
import type { SourceUnit, SourceUnitRow } from "../src/model.js";
import { UnitMigrator } from "../src/pipeline/migrate-unit.js";
import { createS3Client } from "../src/s3.js";
import { assertContiguous, toChangesetRecord } from "../src/source/changeset-converter.js";
import { collectFileIDs } from "../src/source/file-references.js";
import { buildPdfSnapshot, buildSheetBlock, buildWorkbookSnapshot, orderResources } from "../src/source/snapshot-builder.js";
import type { ChangesetRow } from "../src/source/universer-database.js";
import type { UnitReader } from "../src/source/unit-reader.js";
import { migratedBlockID, prefixSnapshotBlocks, type TargetStore, type TargetUnitState } from "../src/target/target-store.js";
import { MigrationVerifier } from "../src/verify/verifier.js";

const decoder = new TextDecoder();

const unit: SourceUnitRow = {
  unitID: "unit-1",
  type: UniverType.UNIVER_SHEET,
  creator: "alice",
  name: "Ledger",
  createdAtMs: 1_000,
  deletedAtMs: null,
  purgeStatus: "",
  customerIdempotencyKey: null,
  customerMetaData: "",
};

function changesetRow(overrides: Partial<ChangesetRow> = {}): ChangesetRow {
  return {
    revision: 3,
    baseRev: 1,
    type: UniverType.UNIVER_SHEET,
    userID: "bob",
    mutations: [{ id: "sheet.mutation.set-range-values", data: '{"cellValue":{}}' }],
    sid: "session-1",
    reqID: 2,
    createdAtMs: 1_795_684_937_976,
    ...overrides,
  };
}

describe("toChangesetRecord", () => {
  it("chains the base revision, because Universer keeps the client's original base", () => {
    expect(toChangesetRecord("unit-1", UniverType.UNIVER_SHEET, changesetRow()).baseRev).toBe(2);
  });

  it("keeps mutation data as the serialized string", () => {
    const record = toChangesetRecord("unit-1", UniverType.UNIVER_SHEET, changesetRow());
    expect(record.mutations).toEqual([{ id: "sheet.mutation.set-range-values", data: '{"cellValue":{}}' }]);
  });

  it("writes an empty memberID and the creation time in seconds", () => {
    const record = toChangesetRecord("unit-1", UniverType.UNIVER_SHEET, changesetRow());
    expect(record.memberID).toBe("");
    expect(record.createTime).toBe(1_795_684_937);
  });

  it("gives server-written changesets a per-revision sid", () => {
    const record = toChangesetRecord("unit-1", UniverType.UNIVER_SHEET, changesetRow({ sid: "", reqID: 1 }));
    expect(record.sid).toBe("universer-server-3");
    expect(record.reqId).toBe(1);
  });

  it("rejects mutations that are not { id, data } strings", () => {
    const row = changesetRow({ mutations: [{ id: "x", data: { parsed: true } }] });
    expect(() => toChangesetRecord("unit-1", UniverType.UNIVER_SHEET, row)).toThrow(/not \{ id, data \}/);
  });
});

describe("assertContiguous", () => {
  it("accepts revisions without gaps", () => {
    expect(() => assertContiguous([changesetRow({ revision: 2 }), changesetRow({ revision: 3 })], 2)).not.toThrow();
  });

  it("rejects a gap", () => {
    expect(() => assertContiguous([changesetRow({ revision: 2 }), changesetRow({ revision: 4 })], 2)).toThrow(/expected revision 3/);
  });
});

describe("snapshot builder", () => {
  it("keeps the order of the resource references and skips missing resources", () => {
    const resources = orderResources(
      ["r2", "missing", "r1"],
      [
        { resourceID: "r1", name: "A", data: "1" },
        { resourceID: "r2", name: "B", data: "" },
      ],
    );
    expect(resources).toEqual([
      { id: "r2", name: "B", data: "" },
      { id: "r1", name: "A", data: "1" },
    ]);
  });

  it("fills name and creator from the unit row and encodes metadata as JSON bytes", () => {
    const snapshot = buildWorkbookSnapshot(
      unit,
      {
        revision: 50,
        snapshotID: "s",
        sheetOrder: ["sheet-1"],
        blockIDsBySheet: { "sheet-1": ["b1"] },
        resourceIDs: [],
        originalMeta: { locale: "zhCN" },
      },
      [{ sheetID: "sheet-1", type: 0, name: "Sheet1", rowCount: 10, columnCount: 5, originalMeta: {} }],
      [],
    );
    expect(snapshot.workbook?.name).toBe("Ledger");
    expect(snapshot.workbook?.creator).toBe("alice");
    expect(snapshot.workbook?.blockMeta).toEqual({ "sheet-1": { sheetID: "sheet-1", blocks: ["b1"] } });
    expect(JSON.parse(decoder.decode(snapshot.workbook?.originalMeta))).toEqual({ locale: "zhCN" });
  });

  it("fails when a sheet in the order has no worksheet row", () => {
    const row = { revision: 1, snapshotID: "s", sheetOrder: ["gone"], blockIDsBySheet: {}, resourceIDs: [], originalMeta: {} };
    expect(() => buildWorkbookSnapshot(unit, row, [], [])).toThrow(/no worksheet rows/);
  });

  it("decodes the base64 originalMeta of a protojson PdfMeta", () => {
    const pdfUnit = { ...unit, type: UniverType.UNIVER_PDF };
    const snapshot = buildPdfSnapshot(pdfUnit, {
      revision: 1,
      resourceIDs: [],
      originalMeta: { rev: 1, unitID: "unit-1", originalMeta: Buffer.from('{"a":1}').toString("base64") },
    });
    expect(decoder.decode(snapshot.pdf?.originalMeta)).toBe('{"a":1}');
    expect(snapshot.pdf?.name).toBe("Ledger");
  });

  it("treats an empty block object as {}", () => {
    expect(decoder.decode(buildSheetBlock("b", 0, 9, new Uint8Array()).data)).toBe("{}");
  });
});

describe("collectFileIDs", () => {
  it("finds imported images in resources and mutations, and PDF file fields", () => {
    const drawing = JSON.stringify({ s1: { data: { d1: { imageSourceType: "UUID", source: "file-1" } } } });
    const inline = JSON.stringify({ d2: { imageSourceType: "URL", source: "data:image/png;base64,AAAA" } });
    const ids = collectFileIDs(
      [
        {
          unitID: "u",
          type: UniverType.UNIVER_SHEET,
          rev: 1,
          workbook: {
            unitID: "u",
            rev: 1,
            name: "",
            creator: "",
            sheetOrder: [],
            sheets: {},
            blockMeta: {},
            resources: [{ name: "SHEET_DRAWING_PLUGIN", data: drawing }, { name: "OTHER", data: inline }],
            originalMeta: new Uint8Array(),
          },
          doc: undefined,
          slide: undefined,
          board: undefined,
        },
        {
          unitID: "p",
          type: UniverType.UNIVER_PDF,
          rev: 1,
          workbook: undefined,
          doc: undefined,
          slide: undefined,
          board: undefined,
          pdf: { unitID: "p", rev: 1, name: "", creator: "", sourcePdfFileId: "file-3", originalMeta: new Uint8Array() },
        },
      ],
      [
        {
          unitID: "u",
          type: UniverType.UNIVER_SHEET,
          baseRev: 1,
          revision: 2,
          userID: "",
          memberID: "",
          mutations: [{ id: "sheet.mutation.set-drawing-apply", data: JSON.stringify({ op: { imageSourceType: "UUID", source: "file-2" } }) }],
          metadata: {},
        },
      ],
    );
    expect(ids).toEqual(["file-1", "file-2", "file-3"]);
  });
});

describe("prefixSnapshotBlocks", () => {
  const block = (id: string, text: string) => buildSheetBlock(id, 0, 9, new TextEncoder().encode(text));
  const snapshotWith = (rev: number, ids: string[]) => ({
    unitID: "u",
    type: UniverType.UNIVER_SHEET,
    rev,
    workbook: {
      unitID: "u",
      rev,
      name: "",
      creator: "",
      sheetOrder: ["s"],
      sheets: {},
      resources: [],
      blockMeta: { s: { sheetID: "s", blocks: ids } },
      originalMeta: new Uint8Array(),
    },
    doc: undefined,
    slide: undefined,
    board: undefined,
  });

  it("prefixes blockMeta and sheetBlocks with universer without mutating the source", () => {
    const source = {
      snapshot: snapshotWith(1, ["2117170344111415313", "2117170344111415314"]),
      sheetBlocks: [block("2117170344111415313", "a"), block("2117170344111415314", "b")],
    };
    const prefixed = prefixSnapshotBlocks(source);
    expect(migratedBlockID("2117170344111415313")).toBe("universer2117170344111415313");
    expect(prefixed.snapshot.workbook?.blockMeta["s"]?.blocks).toEqual([
      "universer2117170344111415313",
      "universer2117170344111415314",
    ]);
    expect(prefixed.sheetBlocks.map((b) => b.id)).toEqual([
      "universer2117170344111415313",
      "universer2117170344111415314",
    ]);
    expect(source.snapshot.workbook?.blockMeta["s"]?.blocks).toEqual(["2117170344111415313", "2117170344111415314"]);
  });
});

describe("MigrationVerifier", () => {
  const enc = new TextEncoder();

  function makeAdapterMock(overrides: Partial<Record<keyof IDatabaseAdapter, unknown>> = {}): IDatabaseAdapter {
    const snap1 = {
      unitID: "u1",
      type: UniverType.UNIVER_SHEET,
      rev: 1,
      workbook: {
        unitID: "u1",
        rev: 1,
        name: "T",
        creator: "alice",
        sheetOrder: ["s1"],
        sheets: {},
        resources: [],
        blockMeta: { s1: { sheetID: "s1", blocks: ["universer1"] } },
        originalMeta: enc.encode("{}"),
      },
      doc: undefined,
      slide: undefined,
      board: undefined,
    };
    const snap50 = {
      ...snap1,
      rev: 50,
      workbook: {
        ...snap1.workbook,
        rev: 50,
        blockMeta: { s1: { sheetID: "s1", blocks: ["universer2"] } },
      },
    };
    return {
      getUnit: vi.fn(async () => ({ unitID: "u1", type: UniverType.UNIVER_SHEET, headRevision: 51 })),
      getChangesets: vi.fn(async (_ctx, _id, range: { from: number }) =>
        Array.from({ length: 51 - range.from }, (_, i) => ({
          unitID: "u1",
          type: UniverType.UNIVER_SHEET,
          baseRev: range.from + i,
          revision: range.from + 1 + i,
          userID: "alice",
          memberID: "",
          mutations: [],
          metadata: {},
        })),
      ),
      getSnapshot: vi.fn(async (_ctx, _id, options?: { revision?: number }) => {
        if (options?.revision === 1) return snap1;
        if (options?.revision === 50 || options?.revision === undefined) return snap50;
        return null;
      }),
      getSheetBlock: vi.fn(async (_ctx, _id, blockID: string) => ({
        id: blockID,
        startRow: 0,
        endRow: 9,
        data: enc.encode("{}"),
      })),
      ...overrides,
    } as unknown as IDatabaseAdapter;
  }

  it("verifies unit, all written changesets, historical snapshots and S3 blocks", async () => {
    const adapter = makeAdapterMock();
    const verifier = new MigrationVerifier(adapter, false);
    await expect(
      verifier.verifyStorage({
        unitID: "u1",
        expectedType: UniverType.UNIVER_SHEET,
        expectedHead: 51,
        changesetsFrom: 1,
        snapshotRevisions: [1, 50],
      }),
    ).resolves.toBeUndefined();
    expect(adapter.getSheetBlock).toHaveBeenCalledWith(expect.anything(), "u1", "universer1");
    expect(adapter.getSheetBlock).toHaveBeenCalledWith(expect.anything(), "u1", "universer2");
    await verifier.dispose();
  });

  it("fails storage verification when a historical block is missing", async () => {
    const adapter = makeAdapterMock({
      getSheetBlock: vi.fn(async (_ctx, _id, blockID: string) =>
        blockID === "universer1" ? null : { id: blockID, startRow: 0, endRow: 9, data: enc.encode("{}") },
      ),
    });
    const verifier = new MigrationVerifier(adapter, false);
    await expect(
      verifier.verifyStorage({
        unitID: "u1",
        expectedType: UniverType.UNIVER_SHEET,
        expectedHead: 51,
        changesetsFrom: 1,
        snapshotRevisions: [1, 50],
      }),
    ).rejects.toThrow(/missing block universer1/);
    await verifier.dispose();
  });

  it("fails storage verification when target changesets have a gap", async () => {
    const adapter = makeAdapterMock({
      getUnit: vi.fn(async () => ({ unitID: "u1", type: UniverType.UNIVER_SHEET, headRevision: 3 })),
      getChangesets: vi.fn(async () => [
        { unitID: "u1", type: UniverType.UNIVER_SHEET, baseRev: 1, revision: 2, userID: "a", memberID: "", mutations: [], metadata: {} },
        { unitID: "u1", type: UniverType.UNIVER_SHEET, baseRev: 3, revision: 4, userID: "a", memberID: "", mutations: [], metadata: {} },
      ]),
    });
    const verifier = new MigrationVerifier(adapter, false);
    await expect(
      verifier.verifyStorage({
        unitID: "u1",
        expectedType: UniverType.UNIVER_SHEET,
        expectedHead: 3,
        changesetsFrom: 1,
        snapshotRevisions: [1],
      }),
    ).rejects.toThrow(/expected 3/);
    await verifier.dispose();
  });

  it("rejects verifyReplay when replay verification is disabled", async () => {
    const verifier = new MigrationVerifier(makeAdapterMock(), false);
    await expect(verifier.verifyReplay("u1", 1)).rejects.toThrow(/not enabled/);
    await verifier.dispose();
  });
});

describe("UnitMigrator verification and soft-delete idempotency", () => {
  function makeSource(deletedAtMs: number | null, headRevision = 1): SourceUnit {
    const row: SourceUnitRow = { ...unit, type: UniverType.UNIVER_DOC, deletedAtMs };
    return {
      unit: row,
      snapshots: [
        {
          snapshot: {
            unitID: row.unitID,
            type: UniverType.UNIVER_DOC,
            rev: 1,
            workbook: undefined,
            doc: { unitID: row.unitID, rev: 1, name: row.name, creator: row.creator, resources: [], originalMeta: new Uint8Array() },
            slide: undefined,
            board: undefined,
          },
          sheetBlocks: [],
        },
      ],
      changesets: [],
      headRevision,
      comments: [],
      files: [],
      missingFileIDs: [],
    };
  }

  function makeMocks(state: TargetUnitState | null, replayEnabled = false) {
    const target = {
      getUnitState: vi.fn(async () => state),
      createUnit: vi.fn(async () => undefined),
      appendChangesets: vi.fn(async () => undefined),
      saveSnapshot: vi.fn(async () => undefined),
      insertComments: vi.fn(async () => 0),
      registerFiles: vi.fn(async () => 0),
      setSoftDeleted: vi.fn(async () => undefined),
      markReplayVerified: vi.fn(async () => undefined),
    };
    const verifier = {
      replayEnabled,
      verifyStorage: vi.fn(async () => undefined),
      verifyReplay: vi.fn(async () => ({ fromRevision: 1, headRevision: 1 })),
    };
    return { target, verifier };
  }

  it("runs storage verification by default without replay verification on a new Unit", async () => {
    const source = makeSource(null);
    const { target, verifier } = makeMocks(null, false);
    const migrator = new UnitMigrator({
      reader: { read: vi.fn(async () => source) } as unknown as UnitReader,
      target: target as unknown as TargetStore,
      verifier: verifier as unknown as MigrationVerifier,
      defaultCreatorID: "universer-migration",
    });

    const result = await migrator.migrate(source.unit);
    expect(result.status).toBe("migrated");
    expect(result.verified).toBeUndefined();
    expect(verifier.verifyStorage).toHaveBeenCalledTimes(1);
    expect(verifier.verifyReplay).not.toHaveBeenCalled();
    expect(target.markReplayVerified).not.toHaveBeenCalled();
  });

  it("runs replay verification and records verifiedHead when --verify-replay is enabled", async () => {
    const source = makeSource(null);
    const { target, verifier } = makeMocks(null, true);
    const migrator = new UnitMigrator({
      reader: { read: vi.fn(async () => source) } as unknown as UnitReader,
      target: target as unknown as TargetStore,
      verifier: verifier as unknown as MigrationVerifier,
      defaultCreatorID: "universer-migration",
    });

    const result = await migrator.migrate(source.unit);
    expect(result.status).toBe("migrated");
    expect(result.verified).toBe(true);
    expect(verifier.verifyStorage).toHaveBeenCalledTimes(1);
    expect(verifier.verifyReplay).toHaveBeenCalledWith(source.unit.unitID, 1);
    expect(target.markReplayVerified).toHaveBeenCalledWith(source.unit.unitID, 1);
  });

  it("backfills replay verification on an already-migrated soft-deleted Unit and restores trash state on failure", async () => {
    const source = makeSource(1_700_000_000_000);
    const { target, verifier } = makeMocks(
      {
        headRevision: 1,
        deletedStatus: "soft",
        deletedAtMs: 1_700_000_000_000,
        snapshotRevision: 1,
        verifiedHead: null,
      },
      true,
    );
    verifier.verifyReplay.mockRejectedValueOnce(new Error("replay boom"));
    const migrator = new UnitMigrator({
      reader: { read: vi.fn(async () => source) } as unknown as UnitReader,
      target: target as unknown as TargetStore,
      verifier: verifier as unknown as MigrationVerifier,
      defaultCreatorID: "universer-migration",
    });

    const result = await migrator.migrate(source.unit);
    expect(result.status).toBe("failed");
    expect(result.error).toContain("replay boom");
    expect(target.setSoftDeleted).toHaveBeenNthCalledWith(1, source.unit.unitID, null);
    expect(target.setSoftDeleted).toHaveBeenNthCalledWith(2, source.unit.unitID, 1_700_000_000_000);
    expect(target.markReplayVerified).not.toHaveBeenCalled();
  });

  it("skips replay and writes zero updates when verifiedHead already matches", async () => {
    const source = makeSource(1_700_000_000_000);
    const { target, verifier } = makeMocks(
      {
        headRevision: 1,
        deletedStatus: "soft",
        deletedAtMs: 1_700_000_000_000,
        snapshotRevision: 1,
        verifiedHead: 1,
      },
      true,
    );
    const migrator = new UnitMigrator({
      reader: { read: vi.fn(async () => source) } as unknown as UnitReader,
      target: target as unknown as TargetStore,
      verifier: verifier as unknown as MigrationVerifier,
      defaultCreatorID: "universer-migration",
    });

    const result = await migrator.migrate(source.unit);
    expect(result.status).toBe("up-to-date");
    expect(result.verified).toBe(true);
    expect(target.setSoftDeleted).not.toHaveBeenCalled();
    expect(verifier.verifyStorage).not.toHaveBeenCalled();
    expect(verifier.verifyReplay).not.toHaveBeenCalled();
  });

  it("performs zero writes when a soft-deleted Unit is already up-to-date", async () => {
    const source = makeSource(1_700_000_000_000);
    const { target, verifier } = makeMocks({
      headRevision: 1,
      deletedStatus: "soft",
      deletedAtMs: 1_700_000_000_000,
      snapshotRevision: 1,
      verifiedHead: null,
    });
    const migrator = new UnitMigrator({
      reader: { read: vi.fn(async () => source) } as unknown as UnitReader,
      target: target as unknown as TargetStore,
      verifier: verifier as unknown as MigrationVerifier,
      defaultCreatorID: "universer-migration",
    });

    const result = await migrator.migrate(source.unit);
    expect(result.status).toBe("up-to-date");
    expect(result.softDeleted).toBe(true);
    expect(target.setSoftDeleted).not.toHaveBeenCalled();
    expect(verifier.verifyStorage).not.toHaveBeenCalled();
    expect(verifier.verifyReplay).not.toHaveBeenCalled();
  });

  it("updates deleted state once and reports resumed when a Unit is restored without new revisions", async () => {
    const source = makeSource(null);
    const { target, verifier } = makeMocks({
      headRevision: 1,
      deletedStatus: "soft",
      deletedAtMs: 1_700_000_000_000,
      snapshotRevision: 1,
      verifiedHead: null,
    });
    const migrator = new UnitMigrator({
      reader: { read: vi.fn(async () => source) } as unknown as UnitReader,
      target: target as unknown as TargetStore,
      verifier: verifier as unknown as MigrationVerifier,
      defaultCreatorID: "universer-migration",
    });

    const result = await migrator.migrate(source.unit);
    expect(result.status).toBe("resumed");
    expect(result.softDeleted).toBe(false);
    expect(target.setSoftDeleted).toHaveBeenCalledTimes(1);
    expect(target.setSoftDeleted).toHaveBeenCalledWith(source.unit.unitID, null);
  });
});

describe("S3 configuration", () => {
  it("parses boolean environment variables and rejects invalid values", () => {
    expect(parseBooleanEnv("UNIVERSER_S3_PATH_STYLE", undefined)).toBeUndefined();
    expect(parseBooleanEnv("UNIVERSER_S3_PATH_STYLE", "")).toBeUndefined();
    expect(parseBooleanEnv("UNIVERSER_S3_PATH_STYLE", "true")).toBe(true);
    expect(parseBooleanEnv("UNIVERSER_S3_PATH_STYLE", "1")).toBe(true);
    expect(parseBooleanEnv("UNIVERSER_S3_PATH_STYLE", "FALSE")).toBe(false);
    expect(parseBooleanEnv("UNIVERSER_S3_PATH_STYLE", "0")).toBe(false);
    expect(() => parseBooleanEnv("UNIVERSER_S3_PATH_STYLE", "yes")).toThrow(/must be true, false, 1 or 0/);
  });

  it("requires S3 access key ID and secret access key to be set together", () => {
    const baseConfig: MigrationConfig = {
      source: {
        databaseUrl: "postgres://localhost/univer",
        s3: { region: "us-east-1", bucket: "univer", forcePathStyle: false, accessKeyId: "only-id" },
      },
      target: {
        databaseUrl: "postgres://localhost/collab",
        s3: { region: "us-east-1", bucket: "collab", forcePathStyle: false },
      },
      unitIDs: [],
      concurrency: 4,
      dryRun: false,
      verifyReplay: false,
      defaultCreatorID: "universer-migration",
      manifestPath: "manifest.jsonl",
    };
    expect(() => validateConfig(baseConfig)).toThrow(/Source S3 access key ID and secret access key must be set together/);
  });

  it("applies forcePathStyle and WHEN_REQUIRED checksums on S3Client", async () => {
    const virtualHosted = createS3Client({ region: "oss-cn-shenzhen", bucket: "univer", forcePathStyle: false });
    const pathStyle = createS3Client({
      region: "us-east-1",
      bucket: "univer",
      endpoint: "http://minio:9000",
      forcePathStyle: true,
    });
    try {
      expect(virtualHosted.config.forcePathStyle).toBe(false);
      expect(pathStyle.config.forcePathStyle).toBe(true);
      expect(await virtualHosted.config.requestChecksumCalculation()).toBe("WHEN_REQUIRED");
      expect(await virtualHosted.config.responseChecksumValidation()).toBe("WHEN_REQUIRED");
    } finally {
      virtualHosted.destroy();
      pathStyle.destroy();
    }
  });
});
