import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";

export interface S3StorageConfig {
  readonly client: S3Client;
  readonly bucket: string;
}

/**
 * Creates an S3-compatible client (RustFS in compose.yaml; swap endpoint and credentials
 * for AWS S3, OSS, MinIO, or R2 in production) and ensures the demo bucket exists.
 */
export async function createS3Client(): Promise<S3StorageConfig> {
  const endpoint = process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000";
  const region = process.env.S3_REGION ?? "us-east-1";
  const bucket = process.env.S3_BUCKET ?? "univer-files";
  const accessKeyId = process.env.S3_ACCESS_KEY_ID ?? "univer";
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY ?? "univer-secret";

  // `requestChecksumCalculation` / `responseChecksumValidation: "WHEN_REQUIRED"` ensures
  // compatibility with S3-compatible services; `expectContinueHeader: false` reuses pooled
  // connections when uploading large Sheet blocks or files.
  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    expectContinueHeader: false,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId, secretAccessKey },
  });

  try {
    await ensureBucket(client, bucket);
  } catch (error) {
    client.destroy();
    throw error;
  }

  return { client, bucket };
}

async function ensureBucket(client: S3Client, bucket: string): Promise<void> {
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists") {
      return;
    }
    throw error;
  }
}
