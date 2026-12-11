import { GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3"
import { Effect, Layer, Option } from "effect"
import { ArtifactStore, isSafeKey } from "../../application/artifacts/ArtifactStore.ts"
import { RepositoryError } from "../../domain/errors.ts"

// Artefacts in S3, for production: every worker writes and the API reads the
// same bucket. Credentials come from the usual AWS chain (the task's role in
// ECS, or the environment). Old artefacts are deleted by the bucket's
// lifecycle rule (expire `runs/` after the retention period), not by Ferrit:
// S3 does it without listing the bucket.

export interface S3ArtifactStoreConfig {
  readonly bucket: string
  readonly region: string
  /** Keys are stored under this prefix, e.g. `ferrit/`. Default none. */
  readonly prefix?: string
  /** An S3-compatible endpoint (path-style), for tests or other providers. */
  readonly endpoint?: string
  /** Explicit credentials, for tests; otherwise the default AWS chain. */
  readonly credentials?: { readonly accessKeyId: string; readonly secretAccessKey: string }
}

const fail = (operation: string) => (cause: unknown) => new RepositoryError({ cause, operation })

export const S3ArtifactStore = {
  layer: (config: S3ArtifactStoreConfig) =>
    Layer.effect(
      ArtifactStore,
      Effect.acquireRelease(
        Effect.sync(() =>
          new S3Client({
            region: config.region,
            ...(config.endpoint === undefined ? {} : { endpoint: config.endpoint, forcePathStyle: true }),
            ...(config.credentials === undefined ? {} : { credentials: config.credentials }),
          })
        ),
        (client) => Effect.sync(() => client.destroy()),
      ).pipe(Effect.map((client) => {
        const keyOf = (key: string) => {
          if (!isSafeKey(key)) throw new Error(`Unsafe artefact key: ${key}`)
          return `${config.prefix ?? ""}${key}`
        }
        return ArtifactStore.of({
          put: (key, artifact) =>
            Effect.tryPromise({
              try: (signal) =>
                client.send(new PutObjectCommand({ Bucket: config.bucket, Key: keyOf(key), Body: artifact.bytes, ContentType: artifact.contentType }), { abortSignal: signal }),
              catch: fail("ArtifactStore.put"),
            }).pipe(Effect.asVoid),
          get: (key) =>
            Effect.tryPromise({
              try: async (signal) => {
                try {
                  const object = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: keyOf(key) }), { abortSignal: signal })
                  const bytes = object.Body === undefined ? new Uint8Array() : await object.Body.transformToByteArray()
                  return Option.some({ bytes, contentType: object.ContentType ?? "application/octet-stream" })
                } catch (error) {
                  if (error instanceof NoSuchKey || (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)) return Option.none()
                  throw error
                }
              },
              catch: fail("ArtifactStore.get"),
            }),
          // The bucket's lifecycle rule does this.
          removeBefore: () => Effect.succeed(0),
        })
      })),
    ),
}
