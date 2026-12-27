import { UniverBoardsPlugin } from "@univerjs-pro/boards";
import { UniverBoardsChartPlugin } from "@univerjs-pro/boards-chart";
import { UniverBoardsChartUIPlugin } from "@univerjs-pro/boards-chart-ui";
import { UniverBoardsExchangeClientPlugin } from "@univerjs-pro/boards-exchange-client";
import { UniverBoardsLatexUIPlugin } from "@univerjs-pro/boards-latex-ui";
import { UniverBoardsMindPlugin } from "@univerjs-pro/boards-mind";
import { UniverBoardsMindUIPlugin } from "@univerjs-pro/boards-mind-ui";
import { UniverBoardsTablePlugin } from "@univerjs-pro/boards-table";
import { UniverBoardsTableUIPlugin } from "@univerjs-pro/boards-table-ui";
import { UniverBoardsUIPlugin } from "@univerjs-pro/boards-ui";
import { UniverChartEmbedPlugin } from "@univerjs-pro/chart-embed";
import { UniverDocsLatexPlugin } from "@univerjs-pro/docs-latex";
import { UniverDocsLatexUIPlugin } from "@univerjs-pro/docs-latex-ui";
import { UniverProFormulaEnginePlugin } from "@univerjs-pro/engine-formula";
import { UniverExchangeClientPlugin } from "@univerjs-pro/exchange-client";
import { UniverInkPlugin } from "@univerjs-pro/ink";
import { UniverInkUIPlugin } from "@univerjs-pro/ink-ui";
import type { Univer } from "@univerjs/core";
import { UniverDocsLayoutWorkerPlugin, UniverDocsPlugin } from "@univerjs/docs";
import { UniverDocsUIPlugin } from "@univerjs/docs-ui";
import { UniverUIPlugin } from "@univerjs/ui";
import { UniverBoardsHistoryUIPlugin } from "@univerjs-pro/boards-history-ui";
import { UniverBoardsPrintPlugin } from "@univerjs-pro/boards-print";
import { UniverBoardsThreadCommentUIPlugin } from "@univerjs-pro/boards-thread-comment-ui";
import { UniverThreadCommentDataSourcePlugin } from "@univerjs-pro/thread-comment-datasource";
import type { MountUniverEditorOptions } from "../../types";
import { registerCollaborationClient } from "../../collaboration";
import { exchangeClientConfig, historyConfig } from "../../config";
import { CustomBoardsImportExportPlugin } from "../../import-export/boards/plugin";

import "@univerjs-pro/boards/facade";
import "@univerjs-pro/boards-ui/facade";
import "@univerjs-pro/boards-chart/facade";
import "@univerjs-pro/boards-exchange-client/facade";
import "@univerjs-pro/boards-mind/facade";
import "@univerjs-pro/boards-table/facade";
import "@univerjs-pro/boards-thread-comment/facade";
import "@univerjs-pro/chart-ui/facade";
import "@univerjs-pro/docs-latex/facade";
import "@univerjs-pro/engine-chart/facade";
import "@univerjs-pro/exchange-client/facade";
import "@univerjs-pro/shape-thread-comment/facade";
import "@univerjs/docs/facade";
import "@univerjs/thread-comment/facade";

export function registerBoardUnit(
  univer: Univer,
  options: MountUniverEditorOptions,
) {
  univer.registerPlugin(UniverUIPlugin, {
    container: options.container,
    ribbonType: "grid",
    header: false,
    toolbar: false,
    footer: false,
  });
  univer.registerPlugin(UniverDocsPlugin);
  univer.registerPlugin(UniverDocsLayoutWorkerPlugin, {
    workerFactory: () => new Worker(new URL("../doc/worker.ts", import.meta.url), { type: "module" }),
  });
  univer.registerPlugin(UniverDocsUIPlugin);
  univer.registerPlugin(UniverProFormulaEnginePlugin);
  univer.registerPlugin(UniverBoardsPlugin);
  univer.registerPlugin(UniverBoardsUIPlugin);

  univer.registerPlugin(UniverDocsLatexPlugin);
  univer.registerPlugin(UniverDocsLatexUIPlugin);
  univer.registerPlugin(UniverBoardsLatexUIPlugin);
  univer.registerPlugin(UniverInkPlugin);
  univer.registerPlugin(UniverInkUIPlugin);
  univer.registerPlugin(UniverBoardsChartPlugin);
  univer.registerPlugin(UniverBoardsChartUIPlugin);
  univer.registerPlugin(UniverBoardsMindPlugin);
  univer.registerPlugin(UniverBoardsMindUIPlugin);
  univer.registerPlugin(UniverBoardsTablePlugin);
  univer.registerPlugin(UniverBoardsTableUIPlugin);

  // comment
  univer.registerPlugin(UniverBoardsThreadCommentUIPlugin);

  // collaboration
  registerCollaborationClient(univer);
  univer.registerPlugin(UniverChartEmbedPlugin);
  univer.registerPlugin(UniverThreadCommentDataSourcePlugin);

  // history
  univer.registerPlugin(UniverBoardsHistoryUIPlugin, historyConfig(options.container));

  // print
  univer.registerPlugin(UniverBoardsPrintPlugin);

  // exchange (PPTX export)
  univer.registerPlugin(UniverExchangeClientPlugin, exchangeClientConfig);
  univer.registerPlugin(UniverBoardsExchangeClientPlugin);
  univer.registerPlugin(CustomBoardsImportExportPlugin);
}
