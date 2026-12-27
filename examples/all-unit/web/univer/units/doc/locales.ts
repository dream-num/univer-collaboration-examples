import ChartUIEnUS from "@univerjs-pro/chart-ui/locale/en-US";
import ChartUIZhCN from "@univerjs-pro/chart-ui/locale/zh-CN";
import DocsCalloutUIEnUS from "@univerjs-pro/docs-callout-ui/locale/en-US";
import DocsCalloutUIZhCN from "@univerjs-pro/docs-callout-ui/locale/zh-CN";
import DocsChartUIEnUS from "@univerjs-pro/docs-chart-ui/locale/en-US";
import DocsChartUIZhCN from "@univerjs-pro/docs-chart-ui/locale/zh-CN";
import DocsCodeUIEnUS from "@univerjs-pro/docs-code-ui/locale/en-US";
import DocsCodeUIZhCN from "@univerjs-pro/docs-code-ui/locale/zh-CN";
import DocsColumnUIEnUS from "@univerjs-pro/docs-column-ui/locale/en-US";
import DocsColumnUIZhCN from "@univerjs-pro/docs-column-ui/locale/zh-CN";
import DocsLatexUIEnUS from "@univerjs-pro/docs-latex-ui/locale/en-US";
import DocsLatexUIZhCN from "@univerjs-pro/docs-latex-ui/locale/zh-CN";
import DocsListUIEnUS from "@univerjs-pro/docs-list-ui/locale/en-US";
import DocsListUIZhCN from "@univerjs-pro/docs-list-ui/locale/zh-CN";
import DocsQuoteUIEnUS from "@univerjs-pro/docs-quote-ui/locale/en-US";
import DocsQuoteUIZhCN from "@univerjs-pro/docs-quote-ui/locale/zh-CN";
import DocsReferenceEnUS from "@univerjs-pro/docs-reference/locale/en-US";
import DocsReferenceZhCN from "@univerjs-pro/docs-reference/locale/zh-CN";
import DocsReferenceUIEnUS from "@univerjs-pro/docs-reference-ui/locale/en-US";
import DocsReferenceUIZhCN from "@univerjs-pro/docs-reference-ui/locale/zh-CN";
import DocsSdtUIEnUS from "@univerjs-pro/docs-sdt-ui/locale/en-US";
import DocsSdtUIZhCN from "@univerjs-pro/docs-sdt-ui/locale/zh-CN";
import DocsShapeUIEnUS from "@univerjs-pro/docs-shape-ui/locale/en-US";
import DocsShapeUIZhCN from "@univerjs-pro/docs-shape-ui/locale/zh-CN";
import DocsTableUIEnUS from "@univerjs-pro/docs-table-ui/locale/en-US";
import DocsTableUIZhCN from "@univerjs-pro/docs-table-ui/locale/zh-CN";
import EngineChartEnUS from "@univerjs-pro/engine-chart/locale/en-US";
import EngineChartZhCN from "@univerjs-pro/engine-chart/locale/zh-CN";
import EngineFormulaEnUS from "@univerjs/engine-formula/locale/en-US";
import EngineFormulaZhCN from "@univerjs/engine-formula/locale/zh-CN";
import DocsTocUIEnUS from "@univerjs/docs-toc-ui/locale/en-US";
import DocsTocUIZhCN from "@univerjs/docs-toc-ui/locale/zh-CN";
import DocsDrawingEnUS from "@univerjs/preset-docs-drawing/locales/en-US";
import DocsDrawingZhCN from "@univerjs/preset-docs-drawing/locales/zh-CN";
import DocsHyperLinkEnUS from "@univerjs/preset-docs-hyper-link/locales/en-US";
import DocsHyperLinkZhCN from "@univerjs/preset-docs-hyper-link/locales/zh-CN";
import { mergeLocales } from "@univerjs/presets";

export const docLocales = {
  enUS: mergeLocales(
    ChartUIEnUS,
    EngineChartEnUS,
    EngineFormulaEnUS,
    DocsDrawingEnUS,
    DocsHyperLinkEnUS,
    DocsTocUIEnUS,
    DocsSdtUIEnUS,
    DocsCalloutUIEnUS,
    DocsChartUIEnUS,
    DocsCodeUIEnUS,
    DocsColumnUIEnUS,
    DocsLatexUIEnUS,
    DocsListUIEnUS,
    DocsQuoteUIEnUS,
    DocsReferenceEnUS,
    DocsReferenceUIEnUS,
    DocsShapeUIEnUS,
    DocsTableUIEnUS,
  ),
  zhCN: mergeLocales(
    ChartUIZhCN,
    EngineChartZhCN,
    EngineFormulaZhCN,
    DocsDrawingZhCN,
    DocsHyperLinkZhCN,
    DocsTocUIZhCN,
    DocsSdtUIZhCN,
    DocsCalloutUIZhCN,
    DocsChartUIZhCN,
    DocsCodeUIZhCN,
    DocsColumnUIZhCN,
    DocsLatexUIZhCN,
    DocsListUIZhCN,
    DocsQuoteUIZhCN,
    DocsReferenceZhCN,
    DocsReferenceUIZhCN,
    DocsShapeUIZhCN,
    DocsTableUIZhCN,
  ),
};
