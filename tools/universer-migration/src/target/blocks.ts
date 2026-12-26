import { GetObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";

// SDK 1.7.0 PostgresS3DatabaseAdapter._blockKey / _putBlocks.
// PostgreSQL rollback cannot undo a PUT. A retry may reuse exactly the same bytes, never overwrite.
export interface BlockStorage {
  readonly client: S3Client;
  readonly bucket: string;
  readonly prefix?: string;
}

export async function storeBlock(storage: BlockStorage, unitID: string, blockID: string, bytes: Buffer): Promise<void> {
  const key = [storage.prefix, encodeURIComponent(unitID), encodeURIComponent(blockID)].filter(Boolean).join("/");
  const input = { Bucket: storage.bucket, Key: key };
  try {
    await storage.client.send(
      new PutObjectCommand({
        ...input,
        Body: bytes,
        ContentType: "application/vnd.msgpack",
        IfNoneMatch: "*",
      }),
    );
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status !== 412) throw error;
  }
  const response = await storage.client.send(new GetObjectCommand(input));
  if (!response.Body || !bytes.equals(await response.Body.transformToByteArray())) {
    throw new Error(`Target block differs from source: ${key}`);
  }
}
