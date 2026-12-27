import type { ICommand } from "@univerjs/core";
import { CommandType, UniverInstanceType } from "@univerjs/core";
import { IExchangeOperateService } from "../../services/operate.service";
import { isCurrentUnitLoadedFromServer } from "../../services/utils/collaboration";

export const ExportBoardOperation: ICommand = {
  id: "custom-boards-import-export.operation.export-board",
  type: CommandType.OPERATION,
  handler: async (accessor) => {
    const operateService = accessor.get(IExchangeOperateService);
    if (isCurrentUnitLoadedFromServer(accessor, UniverInstanceType.UNIVER_BOARD)) {
      await operateService.exportBoardByUnitId();
    } else {
      await operateService.exportBoardBySnapshot();
    }
    return true;
  },
};
