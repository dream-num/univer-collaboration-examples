import type { UnitSummary } from "../shared/units";
import { IImageIoService, LocaleType, LogLevel } from "@univerjs/core";
import { UniverDocsDrawingPlugin } from "@univerjs/docs-drawing";
import { UniverDrawingPlugin } from "@univerjs/drawing";
import { UniverDrawingUIPlugin } from "@univerjs/drawing-ui";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import UniverPresetSheetsCoreEnUS from "@univerjs/preset-sheets-core/locales/en-US";
import UniverPresetSheetsDrawingEnUS from "@univerjs/preset-sheets-drawing/locales/en-US";
import { createUniver, defaultTheme, mergeLocales } from "@univerjs/presets";
import { UniverSheetsDrawingPlugin } from "@univerjs/sheets-drawing";
import { UniverSheetsDrawingUIPlugin } from "@univerjs/sheets-drawing-ui";
import { UniverCollaborationPlugin } from "@univerjs-pro/collaboration";
import { UniverCollaborationClientPlugin } from "@univerjs-pro/collaboration-client";
import CollaborationClientEnUS from "@univerjs-pro/collaboration-client/locale/en-US";
import {
  BrowserCollaborationSocketService,
  UniverCollaborationClientUIPlugin,
} from "@univerjs-pro/collaboration-client-ui";
import CollaborationClientUIEnUS from "@univerjs-pro/collaboration-client-ui/locale/en-US";
import { ExchangeFormat, UniverExchangeClientPlugin } from "@univerjs-pro/exchange-client";
import { UniverLicensePlugin } from "@univerjs-pro/license";
import { UniverSheetsExchangeClientPlugin } from "@univerjs-pro/sheets-exchange-client";
import "@univerjs-pro/collaboration-client/facade";
import "@univerjs-pro/exchange-client/facade";
import "@univerjs-pro/sheets-exchange-client/facade";
import "./styles.css";
import "@univerjs/preset-sheets-core/lib/index.css";
import "@univerjs/preset-sheets-drawing/lib/index.css";
import "@univerjs-pro/collaboration-client-ui/lib/index.css";

const status = document.querySelector<HTMLElement>("#status")!;
const picker = document.querySelector<HTMLElement>("#picker")!;

const unitID = new URLSearchParams(location.search).get("unit");
const nameInput = document.querySelector<HTMLInputElement>("#file-name")!;
const createButton = document.querySelector<HTMLButtonElement>("#new-file")!;
const refreshButton = document.querySelector<HTMLButtonElement>("#refresh-files")!;
const exchangeActions = document.querySelector<HTMLElement>("#exchange-actions")!;
const importInput = document.querySelector<HTMLInputElement>("#exchange-import")!;

function fileURL(id: string) {
  // Reload the page when switching documents to reconnect using the new routing key.
  return `/?unit=${encodeURIComponent(id)}`;
}

async function listFiles(): Promise<UnitSummary[]> {
  const response = await fetch("/api/units", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load the file list.");
  return (await response.json() as { units: UnitSummary[] }).units;
}

async function refreshFiles() {
  refreshButton.disabled = true;
  try {
    const files = await listFiles();
    const links = await Promise.all(files.map(async (file) => {
      const route = await fetch(`/api/node?unit=${encodeURIComponent(file.unitID)}`, { cache: "no-store" });
      if (!route.ok) throw new Error("Could not determine the document's node.");
      const { node } = await route.json() as { node: string };
      const link = document.createElement("a");
      link.href = fileURL(file.unitID);
      link.title = file.name;
      const name = document.createElement("span");
      name.className = "file-name";
      name.textContent = file.name;
      const badge = document.createElement("span");
      badge.className = "node-badge";
      badge.textContent = node;
      link.append(name, badge);
      if (file.unitID === unitID) {
        link.setAttribute("aria-current", "page");
        document.querySelector<HTMLElement>("#document-title")!.textContent = file.name;
        const documentNode = document.querySelector<HTMLElement>("#document-node")!;
        documentNode.textContent = node;
        documentNode.hidden = false;
      }
      return link;
    }));
    picker.replaceChildren(...links);
    document.querySelector<HTMLElement>("#file-count")!.textContent = String(files.length);
    if (!files.length) {
      const empty = document.createElement("p");
      empty.className = "empty-list";
      empty.textContent = "No files yet";
      picker.append(empty);
    }
    setStatus("");
    return files;
  } finally {
    refreshButton.disabled = false;
  }
}

function setStatus(message: string, isError = false) {
  status.textContent = message;
  status.dataset.kind = isError ? "error" : "info";
}

function showError(error: unknown) {
  setStatus(error instanceof Error ? error.message : String(error), true);
}

async function main() {
  refreshButton.addEventListener("click", () => void refreshFiles().catch(showError));
  createButton.addEventListener("click", async () => {
    if (createButton.disabled) return;
    createButton.disabled = true;
    try {
      const response = await fetch("/api/units", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameInput.value }),
      });
      if (!response.ok) {
        // Gateway and default Express error responses may not be JSON.
        const result = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(result?.error ?? "Could not create the file. Please try again.");
      }
      const { unit } = await response.json() as { unit: UnitSummary };
      location.assign(fileURL(unit.unitID));
    } catch (error) {
      showError(error);
      createButton.disabled = false;
    }
  });
  const files = await refreshFiles();
  if (!unitID) return;
  if (!files.some((file) => file.unitID === unitID)) throw new Error("File not found. Choose a file from the sidebar.");
  document.querySelector<HTMLElement>("#empty-state")!.hidden = true;
  document.querySelector<HTMLElement>("#app")!.hidden = false;

  // The WebSocket path lacks a unitID; add a custom unit query so Nginx routes it with the submissions.
  // The SDK preserves this routing parameter. Its value must match the current document's unitID.
  const routingQuery = new URLSearchParams({ unit: unitID }).toString();

  const httpProtocol = location.protocol === "https:" ? "https" : "http";
  const wsProtocol = location.protocol === "https:" ? "wss" : "ws";
  const baseURL = `${httpProtocol}://${location.host}/universer-api`;

  const { univerAPI } = createUniver({
    locale: LocaleType.EN_US,
    locales: {
      [LocaleType.EN_US]: mergeLocales(
        UniverPresetSheetsCoreEnUS,
        UniverPresetSheetsDrawingEnUS,
        CollaborationClientEnUS,
        CollaborationClientUIEnUS,
      ),
    },
    theme: defaultTheme,
    logLevel: LogLevel.WARN,
    collaboration: true,
    presets: [UniverSheetsCorePreset({ container: "app" })],
    plugins: [
      [UniverDrawingPlugin, { override: [[IImageIoService, null]] }],
      UniverDrawingUIPlugin,
      UniverDocsDrawingPlugin,
      UniverSheetsDrawingPlugin,
      UniverSheetsDrawingUIPlugin,
      [
        UniverLicensePlugin,
        { license: import.meta.env.UNIVER_LICENSE || undefined },
      ],
      UniverCollaborationPlugin,
      [
        UniverCollaborationClientPlugin,
        {
          socketService: BrowserCollaborationSocketService,
          // Use a shorter edit batching delay to make synchronization easier to observe.
          sendChangesetTimeout: 200,
          authzUrl: `${baseURL}/authz`,
          // Reads use round robin; submissions use the path unitID to reach the WebSocket's node.
          snapshotServerUrl: `${baseURL}/snapshot`,
          collabSubmitChangesetUrl: `${baseURL}/comb`,
          // Tickets live in Redis and can be redeemed on any node, so only the WebSocket carries the unit.
          collabWebSocketUrl: `${wsProtocol}://${location.host}/universer-api/comb/connect?${routingQuery}`,
          wsSessionTicketUrl: `${baseURL}/user/session-ticket`,
          uploadFileServerUrl: `${baseURL}/stream/file/upload`,
          signUrlServerUrl: `${baseURL}/file/{fileID}/sign-url`,
          downloadEndpointUrl: `${location.protocol}//${location.host}/`,
        },
      ],
      UniverCollaborationClientUIPlugin,
      [
        UniverExchangeClientPlugin,
        {
          uploadFileServerUrl: `${baseURL}/stream/file/upload`,
          getTaskServerUrl: `${baseURL}/exchange/task/{taskID}`,
          signUrlServerUrl: `${baseURL}/file/{fileID}/sign-url`,
          importServerUrl: `${baseURL}/exchange/{type}/import`,
          exportServerUrl: `${baseURL}/exchange/{type}/export`,
          downloadEndpointUrl: `${location.protocol}//${location.host}/`,
        },
      ],
      [
        UniverSheetsExchangeClientPlugin,
        { minSheetRowCount: 100, minSheetColumnCount: 26 },
      ],
    ],
  });

  const workbook = await univerAPI.getCollaboration().loadSheetAsync(unitID);
  if (!workbook) throw new Error("Document could not be loaded");

  exchangeActions.hidden = false;

  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    setStatus(`Importing ${file.name}…`);
    try {
      const importedUnitID = await univerAPI.importSheetToUnitIdAsync(file);
      if (!importedUnitID) throw new Error("Import did not produce a collaborative Unit.");
      location.assign(fileURL(importedUnitID));
    } catch (error) {
      showError(error);
      importInput.value = "";
    }
  });

  for (const button of exchangeActions.querySelectorAll<HTMLButtonElement>("[data-format]")) {
    button.addEventListener("click", async () => {
      const format = button.dataset.format as ExchangeFormat;
      setStatus(`Exporting ${format.toUpperCase()}…`);
      try {
        await univerAPI.getCollaboration().flush(unitID);
        const sheetId = univerAPI.getActiveWorkbook()?.getActiveSheet().getSheetId();
        const exported = await univerAPI.exportSheetByUnitIdAsync(unitID, format, sheetId);
        if (!exported) throw new Error("Export did not produce a file.");
        univerAPI.downloadFile(exported, unitID, format);
        setStatus(`Exported the current revision as ${format.toUpperCase()}.`);
      } catch (error) {
        showError(error);
      }
    });
  }
}

void main().catch(showError);
