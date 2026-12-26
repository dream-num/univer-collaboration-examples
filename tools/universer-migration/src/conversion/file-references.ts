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
  // JSON escapes can split a UUID marker. Match decoded values and keep the original text for storage.
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return; // Resources may also contain plain text.
    throw error;
  }

  // A valid resource can nest more deeply than the JavaScript call stack permits.
  const pending = [parsed];
  while (pending.length) {
    const value = pending.pop();
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item);
      continue;
    }
    const object = value as Record<string, unknown>;
    const attachment =
      type === UniverType.UNIVER_BASE &&
      object["sourceType"] === "UUID" &&
      typeof object["id"] === "string" &&
      typeof object["name"] === "string";
    const source = object["source"];
    if ((attachment || object["imageSourceType"] === "UUID") && typeof source === "string" && source) {
      ids.add(source);
    }
    for (const child of Object.values(object)) {
      if (typeof child === "object") pending.push(child);
    }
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
