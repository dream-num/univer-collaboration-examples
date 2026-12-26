import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { S3Location } from "./config.js";

export function createS3Client(location: S3Location): S3Client {
  return new S3Client({
    region: location.region,
    forcePathStyle: location.forcePathStyle,
    // Keep compatibility with S3-compatible services (Aliyun OSS, R2, older MinIO) that reject the
    // default request checksums added by newer AWS SDK v3 releases, while still sending checksums
    // when an operation requires them.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    ...(location.endpoint ? { endpoint: location.endpoint } : {}),
    ...(location.accessKeyId && location.secretAccessKey
      ? { credentials: { accessKeyId: location.accessKeyId, secretAccessKey: location.secretAccessKey } }
      : {}),
  });
}

/** Reads whole objects from the Universer bucket. */
export class UniverserBlobStore {
  constructor(
    private readonly _client: S3Client,
    private readonly _bucket: string,
  ) {}

  async check(key: string, size: number): Promise<void> {
    const result = await this._client.send(new HeadObjectCommand({ Bucket: this._bucket, Key: key }));
    if (result.ContentLength !== size) throw new Error(`Unexpected size for object ${key}`);
  }

  async read(key: string, size: number): Promise<Uint8Array> {
    const result = await this._client.send(new GetObjectCommand({ Bucket: this._bucket, Key: key }));
    if (!result.Body) throw new Error(`Object ${key} has no body`);
    const body = await result.Body.transformToByteArray();
    if (body.byteLength !== size) throw new Error(`Unexpected size for object ${key}`);
    return body;
  }
}
