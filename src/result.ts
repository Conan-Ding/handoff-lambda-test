import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { fromIni } from "@aws-sdk/credential-providers";
import { PDFDocument } from "pdf-lib";
import type { E2eConfig } from "./config.js";

export interface ResultPdf {
  /** Where it was found: `s3://bucket/key` or an absolute file path. */
  location: string;
  contentLength: number;
  /** Only known for S3 objects. */
  contentType: string | undefined;
  bytes: Buffer;
  pageCount: number;
}

async function readFromS3(config: E2eConfig, bucket: string, key: string) {
  const s3 = new S3Client({
    region: config.aws.region,
    credentials: config.aws.profile ? fromIni({ profile: config.aws.profile }) : undefined,
  });
  const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const bytes = Buffer.from((await object.Body?.transformToByteArray()) ?? new Uint8Array());
  return { location: `s3://${bucket}/${key}`, bytes, contentLength: head.ContentLength ?? bytes.byteLength, contentType: head.ContentType };
}

async function readFromLocalDir(localDir: string, key: string) {
  const root = resolve(localDir);
  const file = resolve(root, key);
  if (!file.startsWith(root + sep)) throw new Error(`Result key "${key}" escapes the result folder.`);
  const bytes = await readFile(file); // throws ENOENT when the Lambda did not write it
  return { location: file, bytes, contentLength: bytes.byteLength, contentType: undefined };
}

/**
 * Reads the produced PDF back from the configured destination — the result
 * bucket (deployed environments) or the local folder (a handoff running on
 * this machine) — and parses it. Throws if the file doesn't exist, which is
 * how "the handoff did not produce a PDF at the configured destination"
 * surfaces.
 */
export async function fetchResultPdf(config: E2eConfig, key: string): Promise<ResultPdf> {
  const { bucket, localDir } = config.result;
  const found = bucket ? await readFromS3(config, bucket, key) : await readFromLocalDir(localDir!, key);
  const pdf = await PDFDocument.load(found.bytes);
  return { ...found, pageCount: pdf.getPageCount() };
}
