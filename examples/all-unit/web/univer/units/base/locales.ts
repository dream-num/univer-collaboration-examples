import BasesDashboardEnUS from "@univerjs-pro/bases-dashboard/locale/en-US";
import BasesDashboardZhCN from "@univerjs-pro/bases-dashboard/locale/zh-CN";
import BasesDashboardUIEnUS from "@univerjs-pro/bases-dashboard-ui/locale/en-US";
import BasesDashboardUIZhCN from "@univerjs-pro/bases-dashboard-ui/locale/zh-CN";
import EngineFormulaEnUS from "@univerjs/engine-formula/locale/en-US";
import EngineFormulaZhCN from "@univerjs/engine-formula/locale/zh-CN";
import { mergeLocales } from "@univerjs/presets";

export const baseLocales = {
  enUS: mergeLocales(EngineFormulaEnUS, BasesDashboardEnUS, BasesDashboardUIEnUS),
  zhCN: mergeLocales(EngineFormulaZhCN, BasesDashboardZhCN, BasesDashboardUIZhCN),
};
