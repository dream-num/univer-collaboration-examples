import { UniverChartEmbedPlugin } from "@univerjs-pro/chart-embed";
import { UniverDocsCalloutPlugin } from "@univerjs-pro/docs-callout";
import { UniverDocsCalloutUIPlugin } from "@univerjs-pro/docs-callout-ui";
import { UniverDocsChartPlugin } from "@univerjs-pro/docs-chart";
import { UniverDocsChartUIPlugin } from "@univerjs-pro/docs-chart-ui";
import { UniverDocsCodePlugin } from "@univerjs-pro/docs-code";
import { UniverDocsCodeUIPlugin } from "@univerjs-pro/docs-code-ui";
import { UniverDocsColumnPlugin } from "@univerjs-pro/docs-column";
import { UniverDocsColumnUIPlugin } from "@univerjs-pro/docs-column-ui";
import { UniverDocsLatexPlugin } from "@univerjs-pro/docs-latex";
import { UniverDocsLatexUIPlugin } from "@univerjs-pro/docs-latex-ui";
import { UniverDocsListPlugin } from "@univerjs-pro/docs-list";
import { UniverDocsListUIPlugin } from "@univerjs-pro/docs-list-ui";
import { UniverDocsQuotePlugin } from "@univerjs-pro/docs-quote";
import { UniverDocsQuoteUIPlugin } from "@univerjs-pro/docs-quote-ui";
import { UniverDocsReferencePlugin } from "@univerjs-pro/docs-reference";
import { UniverDocsReferenceUIPlugin } from "@univerjs-pro/docs-reference-ui";
import { UniverDocsSdtPlugin } from "@univerjs-pro/docs-sdt";
import { UniverDocsSdtUIPlugin } from "@univerjs-pro/docs-sdt-ui";
import { UniverDocsShapePlugin } from "@univerjs-pro/docs-shape";
import { UniverDocsShapeUIPlugin } from "@univerjs-pro/docs-shape-ui";
import { UniverDocsTablePlugin } from "@univerjs-pro/docs-table";
import { UniverDocsTableUIPlugin } from "@univerjs-pro/docs-table-ui";
import { UniverProFormulaEnginePlugin } from "@univerjs-pro/engine-formula";
import type { Univer } from "@univerjs/core";
import { UniverDocsLayoutWorkerPlugin, UniverDocsPlugin } from "@univerjs/docs";
import { UniverDocsFindReplacePlugin } from "@univerjs/docs-find-replace";
import { UniverDocsTocPlugin } from "@univerjs/docs-toc";
import { UniverDocsTocUIPlugin } from "@univerjs/docs-toc-ui";
import { UniverDocsUIPlugin } from "@univerjs/docs-ui";
import { UniverNetworkPlugin } from "@univerjs/network";
import {
  UniverDocsDrawingPlugin,
  UniverDocsDrawingUIPlugin,
  UniverDrawingUIPlugin,
} from "@univerjs/preset-docs-drawing";
import {
  UniverDocsHyperLinkPlugin,
  UniverDocsHyperLinkUIPlugin,
} from "@univerjs/preset-docs-hyper-link";
import { UniverUIPlugin } from "@univerjs/ui";
import { UniverWatermarkPlugin } from "@univerjs/watermark";
import { UniverDocsExchangeClientPlugin } from "@univerjs-pro/docs-exchange-client";
import { UniverDocsHistoryUIPlugin } from "@univerjs-pro/docs-history-ui";
import { UniverDocsPrintPlugin } from "@univerjs-pro/docs-print";
import { UniverExchangeClientPlugin } from "@univerjs-pro/exchange-client";
import { UniverSheetsExchangeClientPlugin } from "@univerjs-pro/sheets-exchange-client";
import { UniverThreadCommentDataSourcePlugin } from "@univerjs-pro/thread-comment-datasource";
import { UniverDocsThreadCommentUIPlugin } from "@univerjs/docs-thread-comment-ui";
import type { MountUniverEditorOptions } from "../../types";
import { registerCollaborationClient } from "../../collaboration";
import { exchangeClientConfig, historyConfig } from "../../config";
import { CustomDocsImportExportPlugin } from "../../import-export/docs/plugin";

import "@univerjs/docs/facade";
import "@univerjs/docs-ui/facade";
import "@univerjs/docs-drawing/facade";
import "@univerjs/docs-thread-comment/facade";
import "@univerjs/thread-comment/facade";
import "@univerjs/watermark/facade";
import "@univerjs-pro/chart-ui/facade";
import "@univerjs-pro/docs-callout/facade";
import "@univerjs-pro/docs-chart/facade";
import "@univerjs-pro/docs-chart-thread-comment/facade";
import "@univerjs-pro/docs-code/facade";
import "@univerjs-pro/docs-column/facade";
import "@univerjs-pro/docs-drawing-thread-comment/facade";
import "@univerjs-pro/docs-latex/facade";
import "@univerjs-pro/docs-list/facade";
import "@univerjs-pro/docs-quote/facade";
import "@univerjs-pro/docs-reference/facade";
import "@univerjs-pro/docs-shape/facade";
import "@univerjs-pro/docs-table/facade";
import "@univerjs-pro/engine-chart/facade";
import "@univerjs-pro/engine-shape/facade";
import "@univerjs-pro/shape-editor/facade";
import "@univerjs-pro/shape-thread-comment/facade";
import "@univerjs-pro/docs-exchange-client/facade";
import "@univerjs-pro/exchange-client/facade";
import "@univerjs-pro/sheets-exchange-client/facade";

export function registerDocUnit(
  univer: Univer,
  options: MountUniverEditorOptions,
) {
  univer.registerPlugin(UniverNetworkPlugin);
  univer.registerPlugin(UniverProFormulaEnginePlugin);
  univer.registerPlugin(UniverUIPlugin, {
    container: options.container,
    ribbonType: "grid",
  });
  univer.registerPlugin(UniverDocsPlugin);
  univer.registerPlugin(UniverDocsLayoutWorkerPlugin, {
    workerFactory: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  });
  univer.registerPlugin(UniverDocsUIPlugin);
  univer.registerPlugin(UniverDocsFindReplacePlugin);
  univer.registerPlugin(UniverDocsTocPlugin);
  univer.registerPlugin(UniverDocsTocUIPlugin);
  univer.registerPlugin(UniverDocsSdtPlugin);
  univer.registerPlugin(UniverDocsSdtUIPlugin);

  univer.registerPlugin(UniverDrawingUIPlugin);
  univer.registerPlugin(UniverDocsDrawingPlugin);
  univer.registerPlugin(UniverDocsDrawingUIPlugin);
  univer.registerPlugin(UniverDocsHyperLinkPlugin);
  univer.registerPlugin(UniverDocsHyperLinkUIPlugin);
  univer.registerPlugin(UniverDocsCalloutPlugin);
  univer.registerPlugin(UniverDocsCalloutUIPlugin);
  univer.registerPlugin(UniverDocsChartPlugin);
  univer.registerPlugin(UniverDocsChartUIPlugin);
  univer.registerPlugin(UniverDocsCodePlugin);
  univer.registerPlugin(UniverDocsCodeUIPlugin);
  univer.registerPlugin(UniverDocsColumnPlugin);
  univer.registerPlugin(UniverDocsColumnUIPlugin);
  univer.registerPlugin(UniverDocsLatexPlugin);
  univer.registerPlugin(UniverDocsLatexUIPlugin);
  univer.registerPlugin(UniverDocsListPlugin);
  univer.registerPlugin(UniverDocsListUIPlugin);
  univer.registerPlugin(UniverDocsQuotePlugin);
  univer.registerPlugin(UniverDocsQuoteUIPlugin);
  univer.registerPlugin(UniverDocsReferencePlugin);
  univer.registerPlugin(UniverDocsReferenceUIPlugin);
  univer.registerPlugin(UniverDocsShapePlugin);
  univer.registerPlugin(UniverDocsShapeUIPlugin);
  univer.registerPlugin(UniverDocsTablePlugin);
  univer.registerPlugin(UniverDocsTableUIPlugin);
  univer.registerPlugin(UniverWatermarkPlugin);

  // comment
  univer.registerPlugin(UniverDocsThreadCommentUIPlugin);

  // collaboration
  registerCollaborationClient(univer);
  univer.registerPlugin(UniverChartEmbedPlugin);
  univer.registerPlugin(UniverThreadCommentDataSourcePlugin);

  // history
  univer.registerPlugin(UniverDocsHistoryUIPlugin, historyConfig(options.container));

  // print
  univer.registerPlugin(UniverDocsPrintPlugin);

  // exchange: the Sheet client loads too, since a Doc can embed an Excel file
  univer.registerPlugin(UniverExchangeClientPlugin, exchangeClientConfig);
  univer.registerPlugin(UniverSheetsExchangeClientPlugin, { minSheetRowCount: 100, minSheetColumnCount: 26 });
  univer.registerPlugin(UniverDocsExchangeClientPlugin);
  univer.registerPlugin(CustomDocsImportExportPlugin);
}
