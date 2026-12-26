import { open } from "node:fs/promises";
import pg from "pg";
import { validateConfig, type MigrationConfig } from "../config.js";
import { createS3Client, UniverserBlobStore } from "../s3.js";
import { createUniverserPool, UniverserDatabase } from "../source/universer-database.js";
import { TargetStore } from "../target/target-store.js";
import { migrateUnit } from "../unit/migrate-unit.js";

export type UnitResult =
  | Awaited<ReturnType<typeof migrateUnit>>
  | {
      unitID: string;
      status: "failed";
      error: string;
    };

// Serial processing bounds memory to one Unit and makes progress and recovery deterministic.
export async function runMigration(config: MigrationConfig, onResult?: (result: UnitResult) => void) {
  validateConfig(config);
  const manifest = await open(config.manifestPath, "a");
  const sourcePool = createUniverserPool(config.source.databaseUrl, 1);
  const sourceS3 = createS3Client(config.source.s3);
  const pool = config.dryRun ? undefined : new pg.Pool({ connectionString: config.target.databaseUrl, max: 2 });
  // pg evicts broken idle clients and emits the error on the pool. The next Unit can reconnect.
  sourcePool.on("error", (error) => console.error("Idle source connection lost", error.message));
  pool?.on("error", (error) => console.error("Idle target connection lost", error.message));
  const client = config.dryRun ? undefined : createS3Client(config.target.s3);
  try {
    const database = new UniverserDatabase(sourcePool);
    const missing = await database.findMissingColumns();
    if (missing.length) throw new Error(`Expected Universer 1.7.0. Missing ${missing.join(", ")}`);
    const ids = config.unitIDs.length ? [...new Set(config.unitIDs)] : await database.listUnitIDs();
    const reserved = new Set(await database.listHardDeletedUnitIDs());
    await manifest.appendFile(JSON.stringify({ kind: "hard-deleted", unitIDs: [...reserved] }) + "\n");
    const target =
      pool && client
        ? await TargetStore.open(pool, {
            client,
            bucket: config.target.s3.bucket,
            ...(config.target.blockPrefix ? { prefix: config.target.blockPrefix } : {}),
          })
        : undefined;
    if (!config.unitIDs.length) await target?.assertEmpty();
    const blobs = new UniverserBlobStore(sourceS3, config.source.s3.bucket);
    let failed = 0;
    for (const unitID of ids) {
      let result: UnitResult;
      try {
        if (reserved.has(unitID)) throw new Error("Permanently deleted in Universer");
        result = await migrateUnit(unitID, { database, blobs, ...(target ? { target } : {}) });
      } catch (error) {
        failed++;
        result = { unitID, status: "failed", error: error instanceof Error ? error.message : String(error) };
      }
      await manifest.appendFile(JSON.stringify({ kind: "unit", at: new Date().toISOString(), ...result }) + "\n");
      onResult?.(result);
    }
    return { total: ids.length, failed, reserved: reserved.size };
  } finally {
    client?.destroy();
    sourceS3.destroy();
    await Promise.all([pool?.end(), sourcePool.end(), manifest.close()]);
  }
}
