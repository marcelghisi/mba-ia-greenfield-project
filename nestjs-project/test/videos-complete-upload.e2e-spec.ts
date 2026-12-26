import { Logger } from '@nestjs/common';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { originalVideoObject } from '../src/videos/video-objects.util';
import { PROCESS_VIDEO_JOB } from '../src/videos/videos.constants';
import { errorOf, VideosE2eApp } from './support/videos-e2e-app';

const PART_SIZE = 16_777_216;
const LAST_PART_SIZE = 10;

describe('videos-complete-upload', () => {
  // 1. POST /videos/:publicId/upload/complete
  let api: VideosE2eApp;
  // 2. POST /videos/:publicId/upload/complete com Redis indisponível
  let queuelessApi: VideosE2eApp;
  let tokenA: string;
  let publicId: string;

  beforeAll(async () => {
    api = await VideosE2eApp.create();
    await api.storage.ensureBuckets();
  });

  beforeEach(async () => {
    await api.reset();
    tokenA = await api.login('ana@example.com');
    const upload = await api.startUpload(tokenA, PART_SIZE + LAST_PART_SIZE);
    publicId = upload.public_id;
  });

  afterAll(async () => {
    await api.reset();
    await api.close();
  });

  function complete(token: string | null, target = api) {
    return target.call('post', `/videos/${publicId}/upload/complete`, token);
  }

  async function sendBothParts(): Promise<void> {
    await api.sendPart(tokenA, publicId, 1, PART_SIZE);
    await api.sendPart(tokenA, publicId, 2, LAST_PART_SIZE);
  }

  async function expectUntouchedDraft(): Promise<void> {
    expect((await api.findVideo(publicId))?.status).toBe(VideoStatus.DRAFT);
    expect(await api.queue.getJobs()).toEqual([]);
  }

  it('1.1 completes-and-queues-processing', async () => {
    await sendBothParts();

    const res = await complete(tokenA).expect(202);

    expect(res.body).toEqual({
      public_id: publicId,
      status: VideoStatus.PROCESSING,
    });
    const video = (await api.findVideo(publicId))!;
    expect(video.processing_started_at).toBeInstanceOf(Date);
    expect(video.upload_id).toBeNull();
    expect(await api.storage.getObjectSize(originalVideoObject(video.id))).toBe(
      PART_SIZE + LAST_PART_SIZE,
    );
    const jobs = await api.queue.getJobs();
    expect(
      jobs.map(({ name, data }) => ({ name, data: data as unknown })),
    ).toEqual([{ name: PROCESS_VIDEO_JOB, data: { videoId: video.id } }]);
  });

  it('1.2 rejects-missing-parts', async () => {
    await api.sendPart(tokenA, publicId, 1, PART_SIZE);

    const res = await complete(tokenA).expect(409);

    expect(errorOf(res)).toBe('UPLOAD_INCOMPLETE');
    await expectUntouchedDraft();
  });

  it('1.3 rejects-size-mismatch', async () => {
    await api.sendPart(tokenA, publicId, 1, PART_SIZE);
    await api.sendPart(tokenA, publicId, 2, LAST_PART_SIZE - 1);

    const res = await complete(tokenA).expect(409);

    expect(errorOf(res)).toBe('UPLOAD_INCOMPLETE');
    await expectUntouchedDraft();
  });

  it('1.4 is-idempotent-when-repeated', async () => {
    await sendBothParts();
    await complete(tokenA).expect(202);
    await api.videos.update(
      { public_id: publicId },
      { status: VideoStatus.READY },
    );
    await api.queue.obliterate({ force: true });

    const res = await complete(tokenA).expect(202);

    expect(res.body).toEqual({
      public_id: publicId,
      status: VideoStatus.READY,
    });
    expect(await api.queue.getJobs()).toEqual([]);
  });

  it('1.5 handles-concurrent-completion', async () => {
    await sendBothParts();

    await Promise.all([
      complete(tokenA).expect(202),
      complete(tokenA).expect(202),
    ]);

    expect(await api.queue.getJobs()).toHaveLength(1);
    expect((await api.findVideo(publicId))?.status).toBe(
      VideoStatus.PROCESSING,
    );
  });

  it('1.6 hides-video-from-non-owner', async () => {
    const tokenB = await api.login('bia@example.com');

    const res = await complete(tokenB).expect(404);

    expect(errorOf(res)).toBe('VIDEO_NOT_FOUND');
    await complete(null).expect(401);
    await expectUntouchedDraft();
  });

  it('2.1 keeps-processing-when-queue-is-down', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    queuelessApi = await VideosE2eApp.create({
      queue: { host: '127.0.0.1', port: 1 },
    });
    try {
      await sendBothParts();
      const startedAt = Date.now();

      const res = await complete(tokenA, queuelessApi).expect(202);

      expect(Date.now() - startedAt).toBeLessThan(5_000);
      expect(res.body).toMatchObject({ status: VideoStatus.PROCESSING });
      const video = await api.findVideo(publicId);
      expect(video?.status).toBe(VideoStatus.PROCESSING);
      expect(video?.processing_started_at).toBeInstanceOf(Date);
    } finally {
      await queuelessApi.close();
      logError.mockRestore();
    }
  }, 15_000);
});
