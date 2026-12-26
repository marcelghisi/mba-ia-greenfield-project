// invariant: loaded by Jest after dotenv/config, so these values win over .env.
// why: the running worker shares Redis and MinIO with the tests; a separate
// prefix and separate buckets keep it from consuming test jobs or files.
process.env.QUEUE_PREFIX = 'test';
process.env.STORAGE_VIDEOS_BUCKET = 'test-videos';
process.env.STORAGE_THUMBNAILS_BUCKET = 'test-thumbnails';
// why: tests follow signed URLs from inside the container, where the public
// host (localhost) is not the storage.
process.env.STORAGE_PUBLIC_ENDPOINT =
  process.env.STORAGE_ENDPOINT || 'http://minio:9000';
