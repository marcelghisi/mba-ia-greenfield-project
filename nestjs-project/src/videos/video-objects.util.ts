import type { StorageObject } from '../storage/storage.types';

// invariant: keys come only from the internal id, so reprocessing overwrites
// and a user-supplied filename never reaches the storage.
export function originalVideoObject(videoId: string): StorageObject {
  return { bucket: 'videos', key: `${videoId}/original` };
}

export function thumbnailObject(videoId: string): StorageObject {
  return { bucket: 'thumbnails', key: `${videoId}/thumbnail.jpg` };
}
