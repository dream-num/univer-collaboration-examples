import type { LocaleKey } from "../locale/types";
import {
  BoardSettingsMenuContributionSubmenu,
  IBoardSettingsMenuContributionService,
} from "@univerjs-pro/boards-ui";
import { Disposable, ICommandService, Inject, LocaleService } from "@univerjs/core";
import { ExportIcon } from "@univerjs/icons";
import { ExportBoardOperation } from "../commands/operations/exchange.operation";

export class BoardsExportController extends Disposable {
  constructor(
    @ICommandService commandService: ICommandService,
    @Inject(LocaleService) localeService: LocaleService,
    @IBoardSettingsMenuContributionService
    settingsMenuContributionService: IBoardSettingsMenuContributionService,
  ) {
    super();
    this.disposeWithMe(commandService.registerCommand(ExportBoardOperation));
    this.disposeWithMe(
      settingsMenuContributionService.register({
        id: "custom-boards-import-export.settings.export-pptx",
        icon: ExportIcon,
        label: () => localeService.t<LocaleKey>("custom-boards-import-export.saveAsPptx"),
        order: 400,
        group: "output",
        submenu: BoardSettingsMenuContributionSubmenu.SaveAs,
        onClick: async (commands) => {
          await commands.executeCommand(ExportBoardOperation.id);
        },
      }),
    );
  }
}
