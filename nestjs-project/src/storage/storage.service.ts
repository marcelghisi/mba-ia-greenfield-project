import {
  AbortMultipartUploadCommand,
  BucketAlreadyOwnedByYou,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  NoSuchUpload,
  paginateListParts,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import {
  STORAGE_INTERNAL_CLIENT,
  STORAGE_PUBLIC_CLIENT,
} from './storage.constants';
import {
  MultipartUploadNotFoundError,
  StorageUnavailableException,
} from './storage.exceptions';
import type { StorageObject, UploadedPart } from './storage.types';

@Injectable()
export class StorageService implements OnModuleDestroy {
  constructor(
    @Inject(STORAGE_INTERNAL_CLIENT)
    private readonly internalClient: S3Client,
    // invariant: only signs URLs; its host may not be reachable from here.
    @Inject(STORAGE_PUBLIC_CLIENT)
    private readonly publicClient: S3Client,
    @Inject(storageConfig.KEY)
    private readonly config: ConfigType<typeof storageConfig>,
  ) {}

  onModuleDestroy(): void {
    this.internalClient.destroy();
    this.publicClient.destroy();
  }

  async ensureBuckets(): Promise<void> {
    for (const Bucket of [
      this.config.videosBucket,
      this.config.thumbnailsBucket,
    ]) {
      try {
        await this.internalClient.send(new CreateBucketCommand({ Bucket }));
      } catch (error) {
        if (!(error instanceof BucketAlreadyOwnedByYou)) {
          throw this.toStorageError(error);
        }
      }
    }
  }

  async createMultipartUpload(
    object: StorageObject,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.run(() =>
      this.internalClient.send(
        new CreateMultipartUploadCommand({
          ...this.locate(object),
          ContentType: contentType,
        }),
      ),
    );
    if (!UploadId) {
      throw new Error('Storage did not return a multipart upload id');
    }
    return UploadId;
  }

  async listParts(
    object: StorageObject,
    uploadId: string,
  ): Promise<UploadedPart[]> {
    return this.run(async () => {
      const parts: UploadedPart[] = [];
      const pages = paginateListParts(
        { client: this.internalClient },
        { ...this.locate(object), UploadId: uploadId },
      );
      for await (const page of pages) {
        for (const part of page.Parts ?? []) {
          parts.push({
            partNumber: part.PartNumber!,
            sizeBytes: part.Size!,
            etag: part.ETag!,
          });
        }
        // hazard: MinIO sends NextPartNumberMarker "0" on the last page, which
        // makes the SDK paginator start over forever.
        if (!page.IsTruncated) {
          break;
        }
      }
      return parts;
    });
  }

  async completeMultipartUpload(
    object: StorageObject,
    uploadId: string,
    parts: UploadedPart[],
  ): Promise<void> {
    await this.run(() =>
      this.internalClient.send(
        new CompleteMultipartUploadCommand({
          ...this.locate(object),
          UploadId: uploadId,
          MultipartUpload: {
            Parts: parts.map(({ partNumber, etag }) => ({
              PartNumber: partNumber,
              ETag: etag,
            })),
          },
        }),
      ),
    );
  }

  async abortMultipartUpload(
    object: StorageObject,
    uploadId: string,
  ): Promise<void> {
    await this.run(() =>
      this.internalClient.send(
        new AbortMultipartUploadCommand({
          ...this.locate(object),
          UploadId: uploadId,
        }),
      ),
    );
  }

  async putObject(
    object: StorageObject,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.run(() =>
      this.internalClient.send(
        new PutObjectCommand({
          ...this.locate(object),
          Body: body,
          ContentType: contentType,
        }),
      ),
    );
  }

  /** Returns the object size in bytes, or null when it does not exist. */
  async getObjectSize(object: StorageObject): Promise<number | null> {
    try {
      const { ContentLength } = await this.internalClient.send(
        new HeadObjectCommand(this.locate(object)),
      );
      return ContentLength ?? 0;
    } catch (error) {
      if (error instanceof NotFound) {
        return null;
      }
      throw this.toStorageError(error);
    }
  }

  async deleteObject(object: StorageObject): Promise<void> {
    await this.run(() =>
      this.internalClient.send(new DeleteObjectCommand(this.locate(object))),
    );
  }

  async getPartUploadUrl(
    object: StorageObject,
    uploadId: string,
    partNumber: number,
    expiresInSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        ...this.locate(object),
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  /** URL for the client, signed for the public endpoint. */
  async getPublicReadUrl(
    object: StorageObject,
    expiresInSeconds: number,
    contentDisposition?: string,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new GetObjectCommand({
        ...this.locate(object),
        ResponseContentDisposition: contentDisposition,
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  /** URL for processes inside the Docker network, such as FFmpeg. */
  async getInternalReadUrl(
    object: StorageObject,
    expiresInSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.internalClient,
      new GetObjectCommand(this.locate(object)),
      { expiresIn: expiresInSeconds },
    );
  }

  private locate({ bucket, key }: StorageObject): {
    Bucket: string;
    Key: string;
  } {
    const names = {
      videos: this.config.videosBucket,
      thumbnails: this.config.thumbnailsBucket,
    };
    return { Bucket: names[bucket], Key: key };
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw this.toStorageError(error);
    }
  }

  private toStorageError(error: unknown): unknown {
    if (error instanceof NoSuchUpload) {
      return new MultipartUploadNotFoundError();
    }
    if (this.isUnavailable(error)) {
      return new StorageUnavailableException();
    }
    return error;
  }

  // why: the SDK attaches $metadata to every request failure; without a status
  // code no response arrived, and 5xx means the storage could not serve it.
  private isUnavailable(error: unknown): boolean {
    if (!(error instanceof Error) || !('$metadata' in error)) {
      return false;
    }
    const { httpStatusCode } = error.$metadata as { httpStatusCode?: number };
    return httpStatusCode === undefined || httpStatusCode >= 500;
  }
}
