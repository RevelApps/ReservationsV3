import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/**
 * Private object storage for attachments (block B30; decision T12; ADR 0018).
 * Two areas: `quarantine`, where every upload lands, and `clean`, where a
 * file moves only after a clean malware scan. Objects are private: no public
 * path, no presigned URL leaves the server; the API streams a clean file to
 * an authorised user. Keys carry the tenant path
 * (`org/<o>/loc/<l>/res/<r>/<attachment>`).
 */
export type StorageArea = 'quarantine' | 'clean';

export interface ObjectStore {
  put(area: StorageArea, key: string, bytes: Buffer, contentType: string): Promise<void>;
  /** The bytes, or null when the object does not exist. */
  get(area: StorageArea, key: string): Promise<Buffer | null>;
  exists(area: StorageArea, key: string): Promise<boolean>;
  /** Copies an object from one area to the other (same key). */
  copy(from: StorageArea, to: StorageArea, key: string): Promise<void>;
  /** Removes an object; a missing one is not an error. */
  remove(area: StorageArea, key: string): Promise<void>;
}

export interface ObjectStoreConfig {
  endpoint: string | undefined;
  region: string;
  buckets: Record<StorageArea, string>;
  accessKeyId: string;
  secretAccessKey: string;
}

/** OBJECT_STORAGE_* (docs/operations/DEPLOYMENT-AND-OPERATIONS.md); null when storage is not configured. */
export function objectStoreConfigFromEnv(env: Record<string, string | undefined>): ObjectStoreConfig | null {
  const quarantine = env.OBJECT_STORAGE_BUCKET_QUARANTINE;
  const clean = env.OBJECT_STORAGE_BUCKET_CLEAN;
  const accessKeyId = env.OBJECT_STORAGE_ACCESS_KEY;
  const secretAccessKey = env.OBJECT_STORAGE_SECRET_KEY;
  if (!quarantine || !clean || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint: env.OBJECT_STORAGE_ENDPOINT || undefined,
    region: env.OBJECT_STORAGE_REGION || 'eu-central-1',
    buckets: { quarantine, clean },
    accessKeyId,
    secretAccessKey,
  };
}

export function attachmentKey(ids: {
  organisationId: string;
  locationId: string;
  reservationId: string;
  attachmentId: string;
}): string {
  return `org/${ids.organisationId}/loc/${ids.locationId}/res/${ids.reservationId}/${ids.attachmentId}`;
}

/** FEAT-021 part (b): a widget image (`org/<o>/loc/<l>/widget/<asset>`). */
export function widgetAssetKey(ids: { organisationId: string; locationId: string; assetId: string }): string {
  return `org/${ids.organisationId}/loc/${ids.locationId}/widget/${ids.assetId}`;
}

/** FEAT-024 P9 (DR-161 ab): a menu card's PDF (`org/<o>/loc/<l>/menu/<menu>/<sha256>`); a new file gets a new key. */
export function menuFileKey(ids: {
  organisationId: string;
  locationId: string;
  menuId: string;
  sha256: string;
}): string {
  return `org/${ids.organisationId}/loc/${ids.locationId}/menu/${ids.menuId}/${ids.sha256}`;
}

/** An S3-compatible store (path-style addressing, so emulators and EU providers work alike). */
export function s3ObjectStore(config: ObjectStoreConfig): ObjectStore {
  const client = new S3Client({
    region: config.region,
    ...(config.endpoint ? { endpoint: config.endpoint } : {}),
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const bucket = (area: StorageArea) => config.buckets[area];
  const missing = (error: unknown) =>
    error instanceof NoSuchKey ||
    error instanceof NotFound ||
    (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404;
  return {
    async put(area, key, bytes, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket: bucket(area), Key: key, Body: bytes, ContentType: contentType }),
      );
    },
    async get(area, key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket(area), Key: key }));
        return out.Body ? Buffer.from(await out.Body.transformToByteArray()) : Buffer.alloc(0);
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    async exists(area, key) {
      try {
        await client.send(new HeadObjectCommand({ Bucket: bucket(area), Key: key }));
        return true;
      } catch (error) {
        if (missing(error)) return false;
        throw error;
      }
    },
    async copy(from, to, key) {
      await client.send(
        new CopyObjectCommand({
          Bucket: bucket(to),
          Key: key,
          CopySource: `${bucket(from)}/${key.split('/').map(encodeURIComponent).join('/')}`,
        }),
      );
    },
    async remove(area, key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket(area), Key: key }));
    },
  };
}

/** For unit tests without storage; never used by the applications. */
export function memoryObjectStore(): ObjectStore & { objects: Map<string, Buffer> } {
  const objects = new Map<string, Buffer>();
  const id = (area: StorageArea, key: string) => `${area}:${key}`;
  return {
    objects,
    async put(area, key, bytes) {
      objects.set(id(area, key), Buffer.from(bytes));
    },
    async get(area, key) {
      return objects.get(id(area, key)) ?? null;
    },
    async exists(area, key) {
      return objects.has(id(area, key));
    },
    async copy(from, to, key) {
      const bytes = objects.get(id(from, key));
      if (!bytes) throw new Error(`no object ${key} in ${from}`);
      objects.set(id(to, key), bytes);
    },
    async remove(area, key) {
      objects.delete(id(area, key));
    },
  };
}

/** Attachments are switched off: storage is not configured (uploads answer 503). */
export class ObjectStoreOffError extends Error {
  constructor() {
    super('object storage is not configured (OBJECT_STORAGE_*)');
    this.name = 'ObjectStoreOffError';
  }
}
