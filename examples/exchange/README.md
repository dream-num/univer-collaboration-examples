# Server-side import and export

English | [简体中文](./README.zh-CN.md)

A collaborative Sheet whose server imports Office files as collaborative Units and exports Units as
files.

## Run the example

```bash
pnpm example:exchange
```

Open <http://127.0.0.1:3010/?unit=exchange-sheet>. The **Import** / **Export** toolbar above the
editor imports XLS, XLSX, CSV, or TSV as a new collaborative Unit and exports the current revision
as XLSX or CSV. After an import the browser navigates to the new Unit.

- `server/main.ts` assembles the collaboration, File, and Exchange Services and Endpoints.
- `web/main.ts` configures the collaboration and exchange plugins and provides the toolbar.

Units, file metadata, and file contents live in `.data` and survive a restart;
`pnpm --filter @univerjs/collaboration-example-exchange reset` deletes it. Tasks live in the process
and are gone after a restart (for multi-node shared task storage and decoupled Exchange Workers,
see [`multi-node`](../multi-node/README.md) and the Exchange Service README).

## How it works

Import and export are tasks: the client creates one, then polls it until it is done or failed. Both
go through the File Service.

| | Client | Server |
| --- | --- | --- |
| Import | Uploads the source file to the File upload route, calls the import route with the file ID, polls the task | Converts the file, creates the Unit through the collaboration Service, reports the new Unit ID |
| Export | Calls the export route with the Unit ID and format, polls the task, resolves the result file ID through sign-url, downloads it | Reads the Unit, converts it, stores the result as a temporary file, reports the file ID |

The uploaded source file is deleted when its task ends. The File Service removes export results when they expire.

When an XLSX workbook contains embedded images or attachments, the Exchange Service stores them as files of the new Unit on import and reads them back by reference on XLSX export. To connect your own file storage, see the [import and export example in the Exchange Service README](https://github.com/dream-num/univer-collaboration-sdk-community/blob/main/packages/collaboration-exchange-service/README.md#how-conversion-works-under-the-hood).

## Client configuration

`UniverExchangeClientPlugin` takes six URLs: three exchange routes and the three File URLs it shares
with the collaboration client.

```ts
[
  UniverExchangeClientPlugin,
  {
    importServerUrl: `${baseURL}/exchange/{type}/import`,
    exportServerUrl: `${baseURL}/exchange/{type}/export`,
    getTaskServerUrl: `${baseURL}/exchange/task/{taskID}`,
    uploadFileServerUrl: `${baseURL}/stream/file/upload`,
    signUrlServerUrl: `${baseURL}/file/{fileID}/sign-url`,
    downloadEndpointUrl: `${location.protocol}//${location.host}/`,
  },
],
[UniverSheetsExchangeClientPlugin, { minSheetRowCount: 100, minSheetColumnCount: 26 }],
```

`UniverSheetsExchangeClientPlugin` sets the minimum row and column count of an imported worksheet.

The toolbar is the example's own; its buttons call the Facade API:

```ts
import "@univerjs-pro/exchange-client/facade";
import "@univerjs-pro/sheets-exchange-client/facade";

const unitId = await univerAPI.importSheetToUnitIdAsync(file);

const blob = await univerAPI.exportSheetByUnitIdAsync(unitId, ExchangeFormat.XLSX);
univerAPI.downloadFile(blob, unitId, ExchangeFormat.XLSX);
```

The Facade API, the plugin options, and how to keep the built-in menus are in
[Sheets import and export](https://docs.univer.ai/guides/sheets/features/import-export).

## Server assembly

```ts
const exchangeService = new UniverExchangeService({ collabService: service, fileService });

transport.register(endpoint);
// Exchange depends on File: register File before Exchange.
transport.register(new UniverFileEndpoint(fileService));
transport.register(new UniverExchangeEndpoint(exchangeService));
```

Conversion runs in the process through `@univerjs-pro/exchange-node`, which reads the License from
the `UNIVER_LICENSE` and `UNIVER_LICENSE_KEY` environment variables. See
[License](https://docs.univer.ai/server/import-export/license).

Every request in this example is the same user and Unit permissions are not checked.
`UniverExchangeService` has its own middleware chain that executes directly when no middleware is
registered; for production, register `exchangeService.use("import" | "export", ...)`
for authorization. See
[Office Import & Export](https://docs.univer.ai/server/collaboration/extensions/exchange).

## Packages

The Exchange Service and Endpoint are open source under Apache-2.0 in
[univer-collaboration-sdk-community](https://github.com/dream-num/univer-collaboration-sdk-community),
published to npm under the same names and versions as the rest of the SDK. Use them as they are, or
take the source as the reference for your own.

| Package | Description |
| --- | --- |
| [`@univerjs-pro/collaboration-exchange-service`](https://github.com/dream-num/univer-collaboration-sdk-community/blob/main/packages/collaboration-exchange-service/README.md) | `UniverExchangeService`: request validation, ownership, permission middleware, and tasks. Converts through `exchange-node`, creates and reads Units through the collaboration Service, stores files through the File Service. |
| [`@univerjs-pro/collaboration-exchange-endpoint`](https://github.com/dream-num/univer-collaboration-sdk-community/blob/main/packages/collaboration-exchange-endpoint/README.md) | `UniverExchangeEndpoint`: the import, export, and task routes. |

The File packages are listed in the [`file-service`](../file-service/README.md) example.

The conversion itself is closed source. `@univerjs-pro/exchange-node` converts between Office files
and Univer data and decides which formats are supported; `@univerjs-pro/exchange-client` and
`@univerjs-pro/sheets-exchange-client` are its client side. Flow, permissions, and storage are
customized in the Service and Endpoint; the conversion is not.
