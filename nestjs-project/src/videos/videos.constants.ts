export const VIDEOS_QUEUE = 'videos';
export const VIDEOS_MAINTENANCE_QUEUE = 'videos-maintenance';

export const PROCESS_VIDEO_JOB = 'process-video';
export const RECONCILE_VIDEOS_JOB = 'reconcile-videos';
export const CLEANUP_ABANDONED_UPLOADS_JOB = 'cleanup-abandoned-uploads';

export const ACCEPTED_CONTENT_TYPES = ['video/mp4', 'video/webm'] as const;
export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 ** 3;
export const UPLOAD_PART_SIZE_BYTES = 16 * 1024 ** 2;
export const UPLOAD_LIFETIME_MS = 24 * 60 * 60 * 1000;
export const MAX_PARTS_PER_BATCH = 100;
export const PART_URL_LIFETIME_SECONDS = 60 * 60;
export const THUMBNAIL_URL_LIFETIME_SECONDS = 60 * 60;
export const PLAYBACK_URL_LIFETIME_SECONDS = 6 * 60 * 60;
export const DOWNLOAD_URL_LIFETIME_SECONDS = 60 * 60;
export const PROCESSING_URL_LIFETIME_SECONDS = 60 * 60;
export const STUCK_PROCESSING_AFTER_MS = 15 * 60 * 1000;
export const RECONCILE_INTERVAL_MS = 5 * 60 * 1000;
export const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
