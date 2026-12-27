import { UniverProFormulaEnginePlugin } from "@univerjs-pro/engine-formula/worker";
import { UniverLicensePlugin } from "@univerjs-pro/license";
import { UniverSheetsPivotChartWorkerPlugin } from "@univerjs-pro/sheets-pivot-chart/worker";
import { UniverSheetsPivotTablePlugin } from "@univerjs-pro/sheets-pivot/worker";
import { UniverSheetsSlicerPlugin } from "@univerjs-pro/sheets-slicer/worker";
import { LocaleType, Univer } from "@univerjs/core";
import { UniverRPCWorkerThreadPlugin } from "@univerjs/rpc/worker";
import { UniverSheetsFilterPlugin } from "@univerjs/sheets-filter/worker";
import { UniverRemoteSheetsFormulaPlugin } from "@univerjs/sheets-formula/worker";
import { UniverSheetsTablePlugin } from "@univerjs/sheets-table/worker";
import { UniverSheetsPlugin } from "@univerjs/sheets/worker";

// Formula engine for the edit history viewer, which never calculates on the main thread.
const univer = new Univer({
  locale: LocaleType.EN_US,
});

univer.registerPlugin(UniverLicensePlugin, {
  license: import.meta.env.UNIVER_LICENSE || undefined,
});
univer.registerPlugin(UniverProFormulaEnginePlugin);
univer.registerPlugin(UniverSheetsPlugin, { onlyRegisterFormulaRelatedMutations: true });
univer.registerPlugin(UniverSheetsFilterPlugin);
univer.registerPlugin(UniverSheetsTablePlugin);
// The viewer's pivot/slicer plugins sync their mutations here. Register them before the RPC plugin,
// or the first messages arrive before their mutations exist and are reported as unregistered.
univer.registerPlugin(UniverSheetsPivotTablePlugin, { notExecuteFormula: false });
univer.registerPlugin(UniverSheetsPivotChartWorkerPlugin);
univer.registerPlugin(UniverSheetsSlicerPlugin, { notExecuteFormula: false });
univer.registerPlugin(UniverRPCWorkerThreadPlugin);
univer.registerPlugin(UniverRemoteSheetsFormulaPlugin);

(globalThis as typeof globalThis & { univer: Univer }).univer = univer;
