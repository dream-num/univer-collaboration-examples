// Command line entry: parse flags and environment variables into a MigrationConfig, run it, print
// progress and a summary. Secrets (database URLs, access keys) may come from the environment so they
// stay out of the shell history.
import { parseArgs } from "node:util";
import { parseBooleanEnv, type MigrationConfig, type S3Location } from "./config.js";
import { runMigration } from "./batch/run-migration.js";

const HELP = `Usage: pnpm migrate [options]

Offline Universer 1.7.0 to Collaboration SDK 1.7.0. Stop writes first.
Use an empty target. Existing unit IDs fail without overwrite.

  --dry-run             check the source without connecting to the target
  --unit <id>           select a unit (repeatable, default all)
  --manifest <path>     append results (default universer-migration-manifest.jsonl)
  -h, --help

Set UNIVERSER_DATABASE_URL and TARGET_DATABASE_URL. For each side set
UNIVERSER_ or TARGET_ followed by S3_BUCKET, S3_ENDPOINT, S3_REGION,
S3_PATH_STYLE, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY as needed.
TARGET_BLOCK_PREFIX must match the SDK database adapter's s3.prefix.
`;

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      unit: { type: "string", multiple: true },
      "dry-run": { type: "boolean" },
      manifest: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const env = process.env;
  function location(prefix: "UNIVERSER" | "TARGET") {
    const endpoint = env[`${prefix}_S3_ENDPOINT`];
    const accessKeyId = env[`${prefix}_S3_ACCESS_KEY_ID`];
    const secretAccessKey = env[`${prefix}_S3_SECRET_ACCESS_KEY`];
    const pathStyle = `${prefix}_S3_PATH_STYLE`;
    const s3: S3Location = {
      bucket: env[`${prefix}_S3_BUCKET`] ?? "",
      region: env[`${prefix}_S3_REGION`] ?? "us-east-1",
      forcePathStyle: parseBooleanEnv(pathStyle, env[pathStyle]) ?? false,
      ...(endpoint ? { endpoint } : {}),
      ...(accessKeyId ? { accessKeyId } : {}),
      ...(secretAccessKey ? { secretAccessKey } : {}),
    };
    return { s3, databaseUrl: env[`${prefix}_DATABASE_URL`] ?? "" };
  }
  const blockPrefix = env.TARGET_BLOCK_PREFIX;
  const config: MigrationConfig = {
    source: location("UNIVERSER"),
    target: { ...location("TARGET"), ...(blockPrefix ? { blockPrefix } : {}) },
    unitIDs: values.unit ?? [],
    dryRun: values["dry-run"] ?? false,
    manifestPath: values.manifest ?? "universer-migration-manifest.jsonl",
  };
  const summary = await runMigration(config, (result) => {
    console.log(result.unitID, result.status, result.status === "failed" ? result.error : "");
  });
  console.log(
    `Units: ${summary.total}, failed: ${summary.failed}, reserved IDs: ${summary.reserved}. Manifest: ${config.manifestPath}`,
  );
  return summary.failed ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`Migration stopped: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  },
);
