export type StorageBucket = 'videos' | 'thumbnails';

export interface StorageObject {
  bucket: StorageBucket;
  key: string;
}

export interface UploadedPart {
  partNumber: number;
  sizeBytes: number;
  etag: string;
}
