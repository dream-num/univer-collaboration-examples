import type { BoardModel, IBoardData } from "@univerjs-pro/boards";
import type { IDisposable } from "@univerjs/core";
import type { IError } from "@univerjs/protocol";
import type { LocaleKey } from "../locale/types";
import { IBoardExchangeService } from "@univerjs-pro/boards-exchange-client";
import { ExchangeFormat, IExchangeService } from "@univerjs-pro/exchange-client";
import {
  createIdentifier,
  Disposable,
  Inject,
  IResourceLoaderService,
  IUniverInstanceService,
  LocaleService,
  UniverInstanceType,
} from "@univerjs/core";
import { MessageType } from "@univerjs/design";
import { ErrorCode } from "@univerjs/protocol";
import { IMessageService } from "@univerjs/ui";

export interface IExchangeOperateService extends IDisposable {
  exportBoardByUnitId(unitId?: string, unitName?: string): Promise<void>;
  exportBoardBySnapshot(): Promise<void>;
}

export const IExchangeOperateService = createIdentifier<IExchangeOperateService>(
  "custom-boards-import-export.operate.service",
);

export class ExchangeOperateService extends Disposable implements IExchangeOperateService {
  constructor(
    @IBoardExchangeService private readonly _boardExchangeService: IBoardExchangeService,
    @IExchangeService private readonly _exchangeService: IExchangeService,
    @IUniverInstanceService private readonly _univerInstanceService: IUniverInstanceService,
    @IResourceLoaderService private readonly _resourceLoaderService: IResourceLoaderService,
    @Inject(LocaleService) private readonly _localeService: LocaleService,
    @IMessageService private readonly _messageService: IMessageService,
  ) {
    super();
    this.disposeWithMe(
      this._exchangeService.requestState$.subscribe((data) => {
        if (data.error?.code !== ErrorCode.OK) {
          this._showNetworkError(data.error);
        }
      }),
    );
  }

  async exportBoardByUnitId(unitId?: string, unitName?: string): Promise<void> {
    const board = this._getCurrentBoard();
    const name = unitName ?? board.getSnapshot().name;
    this._showDownloadMessage(MessageType.Info);
    const file = await this._boardExchangeService.exportBoardByUnitId(unitId ?? board.getUnitId());
    this._downloadFile(file, name);
  }

  async exportBoardBySnapshot(): Promise<void> {
    const board = this._getCurrentBoard();
    const snapshot =
      this._resourceLoaderService.saveUnit<IBoardData>(board.getUnitId()) ?? board.getSnapshot();
    this._showDownloadMessage(MessageType.Info);
    const file = await this._boardExchangeService.exportBoardBySnapshot(snapshot);
    this._downloadFile(file, snapshot.name);
  }

  private _downloadFile(file: File | undefined, name: string | undefined): void {
    if (!file) {
      return;
    }
    this._exchangeService.downloadFile(
      file,
      name || file.name.split(".").shift() || document.title,
      ExchangeFormat.PPTX,
    );
    this._showDownloadMessage(MessageType.Success);
  }

  private _showDownloadMessage(type: MessageType.Info | MessageType.Success): void {
    this._messageService.show({
      type,
      content:
        type === MessageType.Info
          ? this._localeService.t<LocaleKey>("custom-boards-import-export.downloading")
          : this._localeService.t<LocaleKey>("custom-boards-import-export.downloadSuccess"),
    });
  }

  private _showNetworkError(error?: IError): void {
    let content: string;
    switch (error?.code) {
      case ErrorCode.LICENSE_EXPORT_SIZE_EXCEEDED:
      case ErrorCode.CONNECTOR_DATA_TOO_LARGE:
        content = this._localeService.t<LocaleKey>("custom-boards-import-export.tooLarge");
        break;
      case ErrorCode.LICENSE_EXPORT_QUOTA_EXCEEDED:
        content = this._localeService.t<LocaleKey>(
          "custom-boards-import-export.exportQuotaExceeded",
        );
        break;
      case ErrorCode.LICENSE_INVALID:
      case ErrorCode.LICENSE_POLICY_INVALID:
        content = this._localeService.t<LocaleKey>(
          "custom-boards-import-export.licensePolicyInvalid",
        );
        break;
      case ErrorCode.LICENSE_VERSION_NOT_ALLOWED:
        content = this._localeService.t<LocaleKey>(
          "custom-boards-import-export.licenseVersionNotAllowed",
        );
        break;
      case ErrorCode.LICENSE_UNIT_TYPE_REJECTED:
        content = this._localeService.t<LocaleKey>(
          "custom-boards-import-export.licenseUnitTypeRejected",
        );
        break;
      case ErrorCode.LICENSE_NOT_YET_EFFECTIVE:
        content = this._localeService.t<LocaleKey>(
          "custom-boards-import-export.licenseNotYetEffective",
        );
        break;
      case ErrorCode.LICENSE_USAGE_STATE_INVALID:
      case ErrorCode.LICENSE_USAGE_STORAGE_ERROR:
        content = this._localeService.t<LocaleKey>(
          "custom-boards-import-export.exportQuotaCheckFailed",
        );
        break;
      case ErrorCode.LICENSE_CONCURRENCY_TIMEOUT:
        content = this._localeService.t<LocaleKey>(
          "custom-boards-import-export.licenseConcurrencyTimeout",
        );
        break;
      case ErrorCode.INTERNAL_ERROR:
        content = this._localeService.t<LocaleKey>("custom-boards-import-export.internalError");
        break;
      default:
        content = this._localeService.t<LocaleKey>("custom-boards-import-export.networkError");
        break;
    }
    this._messageService.show({ type: MessageType.Error, content });
  }

  private _getCurrentBoard(): BoardModel {
    const board = this._univerInstanceService.getCurrentUnitOfType<BoardModel>(
      UniverInstanceType.UNIVER_BOARD,
    );
    if (!board) {
      throw new Error(`No unit of type ${UniverInstanceType.UNIVER_BOARD} is currently active.`);
    }
    return board;
  }
}
