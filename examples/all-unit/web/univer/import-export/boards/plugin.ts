import type { MenuConfig } from "@univerjs/ui";
import { UniverBoardsExchangeClientPlugin } from "@univerjs-pro/boards-exchange-client";
import {
  DependentOn,
  IConfigService,
  Inject,
  Injector,
  LocaleService,
  LocaleType,
  Plugin,
  registerDependencies,
  UniverInstanceType,
} from "@univerjs/core";
import { BoardsExportController } from "./controllers/export.controller";
import enUS from "./locale/en-US";
import zhCN from "./locale/zh-CN";
import { ExchangeOperateService, IExchangeOperateService } from "./services/operate.service";

export interface ICustomImportExportConfig {
  menu?: MenuConfig;
}

@DependentOn(UniverBoardsExchangeClientPlugin)
export class CustomBoardsImportExportPlugin extends Plugin {
  static override pluginName = "CUSTOM_BOARDS_IMPORT_EXPORT_PLUGIN";
  static override type = UniverInstanceType.UNIVER_BOARD;

  constructor(
    _config: ICustomImportExportConfig = {},
    @Inject(Injector) protected override readonly _injector: Injector,
    @Inject(LocaleService) private readonly _localeService: LocaleService,
    @IConfigService private readonly _configService: IConfigService,
  ) {
    super();
    this._localeService.load({
      [LocaleType.EN_US]: enUS,
      [LocaleType.ZH_CN]: zhCN,
    });
    if (_config.menu) {
      this._configService.setConfig("menu", _config.menu, { merge: true });
    }
  }

  override onStarting(): void {
    registerDependencies(this._injector, [
      [IExchangeOperateService, { useClass: ExchangeOperateService }],
      [BoardsExportController],
    ]);
  }

  override onReady(): void {
    this.disposeWithMe(this._injector.get(IExchangeOperateService));
    this.disposeWithMe(this._injector.get(BoardsExportController));
  }
}
