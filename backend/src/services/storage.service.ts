import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { HttpError } from './errors';

/**
 * S3 access for project documents.
 *
 * Env:
 *   S3_BUCKET              bucket name (required)
 *   S3_REGION              bucket region (default ap-south-1)
 *   S3_ACCESS_KEY_ID       } optional: an IAM user's keys. When omitted the default AWS
 *   S3_SECRET_ACCESS_KEY   } credential chain is used (e.g. the Amplify compute role).
 *   S3_ENDPOINT            optional S3-compatible endpoint for local development (e.g. MinIO)
 * (Amplify reserves the AWS_ prefix for env vars, hence the S3_ names.)
 */
let client: S3Client | null = null;

export const bucket = () => {
  const b = process.env.S3_BUCKET;
  if (!b) throw new HttpError(503, 'File storage is not configured (S3_BUCKET is missing)');
  return b;
};

const s3 = () => {
  if (client) return client;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  client = new S3Client({
    region: process.env.S3_REGION || 'ap-south-1',
    // Optional S3-compatible endpoint (e.g. MinIO for local development).
    ...(process.env.S3_ENDPOINT && { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true }),
    ...(accessKeyId && secretAccessKey && { credentials: { accessKeyId, secretAccessKey } }),
  });
  return client;
};

/** Pre-signed PUT so the browser uploads straight to S3 (no size limit from the API host). */
export const presignUpload = (key: string, contentType: string, expiresIn = 600) =>
  getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }), { expiresIn });

/** Pre-signed GET that renders in the browser (inline) instead of downloading. */
export const presignView = (key: string, fileName: string, contentType: string, expiresIn = 900) =>
  getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: bucket(),
      Key: key,
      ResponseContentType: contentType,
      ResponseContentDisposition: `inline; filename="${fileName.replace(/["\\\r\n]/g, '_')}"`,
    }),
    { expiresIn }
  );

export const headObject = async (key: string) => {
  try {
    return await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
  } catch (e) {
    if ((e as { name?: string })?.name === 'NotFound') return null;
    throw e;
  }
};

export const putObject = (key: string, body: Buffer, contentType: string) =>
  s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));

export const getObjectBuffer = async (key: string) => {
  const out = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  const bytes = await out.Body!.transformToByteArray();
  return Buffer.from(bytes);
};

export const deleteObject = (key: string) => s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
