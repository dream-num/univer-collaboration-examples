import { UniverType } from "@univerjs/protocol";
import { describe, expect, it } from "vitest";
import { parseBooleanEnv, validateConfig, type MigrationConfig } from "../src/config.js";
import type { SourceUnitRow } from "../src/conversion/rows.js";
import { createS3Client } from "../src/s3.js";
import { assertContiguous, toChangesetRecord } from "../src/conversion/changeset-converter.js";
import { collectFileIDs, fileRecord } from "../src/conversion/file-references.js";
import {
  buildPdfSnapshot,
  buildSheetBlock,
  buildWorkbookSnapshot,
  orderResources,
} from "../src/conversion/snapshot-builder.js";
import type { ChangesetRow } from "../src/conversion/rows.js";
import { convertUnit, type UnitRows } from "../src/conversion/unit.js";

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

  it("rejects malformed mutation JSON before the SDK tries to parse it", () => {
    const row = changesetRow({ mutations: [{ id: "edit", data: "{invalid" }] });
    expect(() => toChangesetRecord("unit-1", UniverType.UNIVER_SHEET, row)).toThrow("Changeset 3 mutation 0");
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
    expect(() => assertContiguous([changesetRow({ revision: 2 }), changesetRow({ revision: 4 })], 2)).toThrow(
      /expected revision 3/,
    );
  });
});

describe("snapshot builder", () => {
  it("keeps the order of the resource references", () => {
    const resources = orderResources(
      ["r2", "r1"],
      [
        { fileID: "", resourceID: "r1", name: "A", data: "1" },
        { fileID: "", resourceID: "r2", name: "B", data: "" },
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
        originalMeta: JSON.stringify({ locale: "zhCN" }),
      },
      [{ sheetID: "sheet-1", type: 0, name: "Sheet1", rowCount: 10, columnCount: 5, originalMeta: "{}" }],
      [],
    );
    expect(snapshot.workbook?.name).toBe("Ledger");
    expect(snapshot.workbook?.creator).toBe("alice");
    expect(snapshot.workbook?.blockMeta).toEqual({ "sheet-1": { sheetID: "sheet-1", blocks: ["universerb1"] } });
    expect(JSON.parse(decoder.decode(snapshot.workbook?.originalMeta))).toEqual({ locale: "zhCN" });
  });

  it("fails when a sheet in the order has no worksheet row", () => {
    const row = {
      revision: 1,
      snapshotID: "s",
      sheetOrder: ["gone"],
      blockIDsBySheet: {},
      resourceIDs: [],
      originalMeta: "{}",
    };
    expect(() => buildWorkbookSnapshot(unit, row, [], [])).toThrow(/no worksheet rows/);
  });

  it("decodes the base64 originalMeta of a protojson PdfMeta", () => {
    const pdfUnit = { ...unit, type: UniverType.UNIVER_PDF };
    const snapshot = buildPdfSnapshot(pdfUnit, {
      revision: 1,
      resourceIDs: [],
      originalMeta: JSON.stringify({
        rev: 1,
        unitID: "unit-1",
        originalMeta: Buffer.from('{"a":1}').toString("base64"),
      }),
    });
    expect(decoder.decode(snapshot.pdf?.originalMeta)).toBe('{"a":1}');
    expect(snapshot.pdf?.name).toBe("Ledger");
  });

  it("treats an empty block object as {}", () => {
    expect(decoder.decode(buildSheetBlock("b", 0, 9, new Uint8Array()).data)).toBe("{}");
  });
});

describe("collectFileIDs", () => {
  it("ignores user-defined FileId keys in mutation data", () => {
    const data = JSON.stringify({ cellValue: { 0: { 0: { custom: { customerFileId: "invoice-42" } } } } });
    const record = toChangesetRecord(
      unit.unitID,
      unit.type,
      changesetRow({
        mutations: [{ id: "sheet.mutation.set-range-values", data }],
      }),
    );
    expect(collectFileIDs([], [record])).toEqual([]);
  });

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
            resources: [
              { name: "SHEET_DRAWING_PLUGIN", data: drawing },
              { name: "OTHER", data: inline },
            ],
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
          pdf: {
            unitID: "p",
            rev: 1,
            name: "",
            creator: "",
            sourcePdfFileId: "file-3",
            originalMeta: new Uint8Array(),
          },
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
          mutations: [
            {
              id: "sheet.mutation.set-drawing-apply",
              data: JSON.stringify({ op: { imageSourceType: "UUID", source: "file-2" } }),
            },
          ],
          metadata: {},
        },
      ],
    );
    expect(ids).toEqual(["file-1", "file-2", "file-3"]);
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
      dryRun: false,
      manifestPath: "manifest.jsonl",
    };
    expect(() => validateConfig(baseConfig)).toThrow(
      /Source S3 access key ID and secret access key must be set together/,
    );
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

describe("Universer 1.7.0 storage branches", () => {
  const sheet: UnitRows = {
    unit,
    snapshots: [
      {
        row: {
          revision: 1,
          snapshotID: "s",
          sheetOrder: ["one"],
          blockIDsBySheet: { one: ["b"] },
          resourceIDs: ["r"],
          originalMeta: "{}",
        },
        worksheets: [{ sheetID: "one", type: 0, name: "one", rowCount: 10, columnCount: 4, originalMeta: "{}" }],
      },
    ],
    resources: [{ resourceID: "r", name: "drawings", fileID: "", data: "inline" }],
    blocks: [{ blockID: "b", fileID: "", startRow: 0, endRow: 9, rows: '{"cell":42}' }],
    changesets: [],
    comments: [],
  };
  const external = {
    ...sheet,
    blocks: [{ ...sheet.blocks[0]!, fileID: "block-file", rows: "{}" }],
    resources: [{ ...sheet.resources[0]!, fileID: "resource-file", data: "" }],
  };
  const bodies = new Map([
    ["resource-file", new TextEncoder().encode("文".repeat(100_000))],
    ["block-file", new TextEncoder().encode('{"cell":43}')],
  ]);

  it.each([UniverType.UNIVER_SHEET, UniverType.UNIVER_BASE])(
    "converts inline and external workbook data for %s",
    (type) => {
      const inline = convertUnit({ ...sheet, unit: { ...unit, type } }, new Map());
      expect(inline.snapshots[0]?.workbook?.resources[0]?.data).toBe("inline");
      expect(decoder.decode(inline.blocks[0]?.data)).toBe('{"cell":42}');
      const stored = convertUnit({ ...external, unit: { ...unit, type } }, bodies);
      expect(stored.snapshots[0]?.workbook?.resources[0]?.data).toBe("文".repeat(100_000));
      expect(decoder.decode(stored.blocks[0]?.data)).toBe('{"cell":43}');
      expect(stored.blocks[0]?.id).toBe("universerb");
      expect(stored.snapshots[0]?.workbook?.blockMeta["one"]?.blocks).toEqual(["universerb"]);
      expect(sheet.blocks[0]?.blockID).toBe("b");
    },
  );

  it("finds Base UUID attachments in table metadata and edits without interpreting custom Sheet data", () => {
    const attachment = { id: "a", name: "report.pdf", sourceType: "UUID", source: "uploaded" };
    const attachments = { a: attachment, b: { ...attachment, sourceType: "URL", source: "https://example.org" } };
    const table = sheet.snapshots[0]!;
    const worksheet = { ...table.worksheets[0]!, originalMeta: JSON.stringify({ resources: { attachments } }) };
    const rows = { ...sheet, snapshots: [{ ...table, worksheets: [worksheet] }] };
    expect(convertUnit(rows, bodies).fileIDs).toEqual([]);
    const type = UniverType.UNIVER_BASE;
    const data = JSON.stringify({
      value: [
        { ...attachment, source: "edited" },
        { ...attachment, sourceType: "BASE64", source: "data:..." },
        { sourceType: "UUID", source: "custom" },
      ],
    });
    const edit = changesetRow({ revision: 2, type, mutations: [{ id: "edit", data }] });
    expect(convertUnit({ ...rows, unit: { ...unit, type }, changesets: [edit] }, bodies).fileIDs).toEqual([
      "edited",
      "uploaded",
    ]);
  });

  it("discovers escaped UUID sources without rewriting the serialized payloads", () => {
    const type = UniverType.UNIVER_BASE;
    const data = String.raw`{"value":[{"id":"a","name":"a.pdf","sourceType":"\u0055UID","source":"edited"}]}`;
    const drawing = String.raw`{"imageSourceType":"UUI\u0044","source":"image"}`;
    const edit = changesetRow({ revision: 2, type, mutations: [{ id: "edit", data }] });
    const plan = convertUnit(
      {
        ...sheet,
        unit: { ...unit, type },
        changesets: [edit],
        resources: [{ ...sheet.resources[0]!, data: drawing }],
      },
      bodies,
    );
    expect(plan.fileIDs).toEqual(["edited", "image"]);
    expect(plan.changesets[0]?.record.mutations[0]?.data).toBe(data);
    expect(plan.snapshots[0]?.workbook?.resources[0]?.data).toBe(drawing);
  });

  it.each([
    { leaf: "0", expected: [] },
    { leaf: String.raw`{"imageSourceType":"UUI\u0044","source":"deep"}`, expected: ["deep"] },
  ])("scans deeply nested resource data with leaf $leaf", ({ leaf, expected }) => {
    const data = '{"custom":' + "[".repeat(50_000) + leaf + "]".repeat(50_000) + "}";
    const resources = [{ ...sheet.resources[0]!, data }];
    expect(convertUnit({ ...sheet, resources }, bodies).fileIDs).toEqual(expected);
  });

  it.each([1, 2])("refuses temporary file source %i without changing ownership", (source) => {
    const file = { fileID: "temp", source, name: "a", size: 1, assign: "owner", objectKey: "key", createdAtMs: 1 };
    expect(() => fileRecord(file)).toThrow("temp");
  });

  it("rejects missing relations instead of silently substituting empty data", () => {
    expect(() => convertUnit({ ...sheet, resources: [] }, bodies)).toThrow("Missing resource r");
    expect(() => convertUnit({ ...sheet, blocks: [] }, bodies)).toThrow("missing block universerb");
    expect(() => convertUnit(external, new Map())).toThrow("Resource r references missing file resource-file");
    expect(() => convertUnit({ ...sheet, blocks: external.blocks }, new Map())).toThrow(
      "Block b references missing file block-file",
    );
  });

  it("preserves JSONB integers beyond JavaScript’s safe range and applies the creator fallback", () => {
    const rows = '{"0":{"0":{"v":9007199254740993}}}';
    const plan = convertUnit(
      { ...sheet, unit: { ...unit, creator: "" }, blocks: [{ ...sheet.blocks[0]!, rows }] },
      bodies,
    );
    expect(decoder.decode(plan.blocks[0]!.data)).toBe(rows);
    expect(plan.record.creatorID).toBe("universer-migration");
    expect(plan.record.metadata).toMatchObject({ migratedFrom: { creator: "" } });
  });

  it("rejects duplicate SDK submission IDs before writing", () => {
    expect(() =>
      convertUnit({ ...sheet, changesets: [changesetRow({ revision: 2 }), changesetRow()] }, bodies),
    ).toThrow("Duplicate submission");
  });

  it("requires revision 1 and changesets reaching every stored snapshot", () => {
    const second = { ...sheet.snapshots[0]!, row: { ...sheet.snapshots[0]!.row, revision: 2 } };
    expect(() => convertUnit({ ...sheet, snapshots: [second] }, bodies)).toThrow("revision 1");
    expect(() => convertUnit({ ...sheet, snapshots: [...sheet.snapshots, second] }, bodies)).toThrow(
      "exceeds changeset head",
    );
  });

  it.each([
    [UniverType.UNIVER_DOC, "doc"],
    [UniverType.UNIVER_SLIDE, "slide"],
    [UniverType.UNIVER_BOARD, "board"],
  ] as const)("reads external resources for %s", (type, field) => {
    const source = convertUnit(
      {
        ...external,
        unit: { ...unit, type },
        blocks: [],
        snapshots: [{ row: { revision: 1, resourceIDs: ["r"], originalMeta: "{}" }, worksheets: [] }],
      },
      bodies,
    );
    expect(source.snapshots[0]?.[field]?.resources[0]?.data).toBe("文".repeat(100_000));
  });

  it("registers PDF assets as well as top-level file references", () => {
    const snapshot = buildPdfSnapshot(
      { ...unit, type: UniverType.UNIVER_PDF },
      {
        revision: 1,
        resourceIDs: [],
        originalMeta: JSON.stringify({ modelJsonFileId: "model", assets: [{ fileId: "asset" }] }),
      },
    );
    expect(collectFileIDs([snapshot], [])).toEqual(["asset", "model"]);
  });

  it("takes the root's solved status and refuses orphan replies", () => {
    const root = {
      threadID: "r",
      replyID: "r",
      content: "hello",
      userID: "u",
      mention: ["v"],
      solved: 1,
      createdAtMs: 11,
      updatedAtMs: 12,
    };
    const reply = { ...root, replyID: "reply", solved: 0 };
    expect(convertUnit({ ...sheet, comments: [reply, root] }, bodies).comments[0]).toMatchObject({
      solved: 1,
      mentions: ["v"],
      updatedAtMs: 12,
    });
    expect(() => convertUnit({ ...sheet, comments: [reply] }, bodies)).toThrow("no root");
  });
});
