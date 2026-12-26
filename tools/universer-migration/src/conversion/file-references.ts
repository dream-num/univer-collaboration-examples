import type { FileRecord } from "@univerjs-pro/collaboration-file-service";
import type { FileRow } from "./rows.js";
import type { ChangesetRecord } from "@univerjs-pro/collaboration-service";
import { FileSource, UniverType, type ISnapshot } from "@univerjs/protocol";

/**
 * Collects file IDs from:
 * - drawing objects with `imageSourceType: "UUID"`, whose `source` is a Universer file ID (images
 *   inserted by Office import), in snapshot resources and in changeset mutation params;
 * - IBaseAttachment in Base table resources and mutation params. Its sourceType identifies uploaded files.
 * - IPdfMeta file references, including IPdfAssetRef.fileId.
 */
export function collectFileIDs(snapshots: readonly ISnapshot[], changesets: readonly ChangesetRecord[]): string[] {
  const ids = new Set<string>();
  const decoder = new TextDecoder();
  for (const snapshot of snapshots) {
    const type = snapshot.type;
    const meta = snapshot.workbook ?? snapshot.doc ?? snapshot.slide ?? snapshot.board;
    for (const resource of meta?.resources ?? []) collectFromJsonText(resource.data, ids, type);
    if (meta) collectFromJsonText(decoder.decode(meta.originalMeta), ids, type);
    for (const sheet of Object.values(snapshot.workbook?.sheets ?? {})) {
      collectFromJsonText(decoder.decode(sheet.originalMeta), ids, type);
    }
    if (snapshot.pdf) {
      // Only IPdfMeta owns these keys. Business data may have unrelated fields ending in FileId.
      const pdf = snapshot.pdf;
      for (const id of [
        pdf.sourcePdfFileId,
        pdf.modelJsonFileId,
        pdf.decodeManifestFileId,
        pdf.editorStateJsonFileId,
        pdf.exportPatchJsonFileId,
      ]) {
        if (id) ids.add(id);
      }
      for (const asset of pdf.assets ?? []) if (asset.fileId) ids.add(asset.fileId);
    }
  }
  for (const changeset of changesets) {
    for (const mutation of changeset.mutations) collectFromJsonText(mutation.data, ids, changeset.type);
  }
  return [...ids].sort();
}

function collectFromJsonText(text: string, ids: Set<string>, type: UniverType): void {
  // Cheap pre-check: most resources and mutations reference no file.
  if (!text.includes("UUID")) return;
  try {
    const parsed: unknown = JSON.parse(text);
    walk(parsed, ids, type);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // Not JSON (for example an empty resource); nothing to collect.
  }
}

function walk(value: unknown, ids: Set<string>, type: UniverType): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, ids, type);
    return;
  }
  if (!value || typeof value !== "object") return;
  const object = value as Record<string, unknown>;
  const attachment =
    type === UniverType.UNIVER_BASE &&
    object["sourceType"] === "UUID" &&
    typeof object["id"] === "string" &&
    typeof object["name"] === "string";
  if (
    (attachment || object["imageSourceType"] === "UUID") &&
    typeof object["source"] === "string" &&
    object["source"]
  ) {
    ids.add(object["source"]);
  }
  for (const child of Object.values(object)) {
    if (typeof child === "object") walk(child, ids, type);
  }
}

// File service registrations point at the existing Universer bucket. IDs in snapshots stay valid.
export function fileRecord(file: FileRow): FileRecord {
  // SDK cleanup deletes temporary imports and exports, including their objects in the source bucket.
  if (file.source === FileSource.HttpImport || file.source === FileSource.HttpExport) {
    throw new Error(`Cannot register temporary file ${file.fileID} as a persistent reference`);
  }
  return {
    fileID: file.fileID,
    name: file.name,
    size: file.size,
    source: file.source,
    assign: file.assign,
    blobKey: file.objectKey,
    createdAt: file.createdAtMs,
    contentType: contentTypeOf(file.name),
  };
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  pdf: "application/pdf",
  json: "application/json",
};

// Universer keeps no content type; it is derived from the file name.
function contentTypeOf(name: string): string {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  return Object.hasOwn(CONTENT_TYPES, extension) ? CONTENT_TYPES[extension]! : "application/octet-stream";
}
