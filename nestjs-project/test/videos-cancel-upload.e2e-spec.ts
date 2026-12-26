import { MultipartUploadNotFoundError } from '../src/storage/storage.exceptions';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { originalVideoObject } from '../src/videos/video-objects.util';
import { errorOf, VideosE2eApp } from './support/videos-e2e-app';

const PART_SIZE = 16_777_216;
const LAST_PART_SIZE = 10;

describe('videos-cancel-upload', () => {
  // 1. DELETE /videos/:publicId/upload
  let api: VideosE2eApp;
  let tokenA: string;
  let publicId: string;

  beforeAll(async () => {
    api = await VideosE2eApp.create();
    await api.storage.ensureBuckets();
  });

  beforeEach(async () => {
    await api.reset();
    tokenA = await api.login('ana@example.com');
    publicId = await startTwoPartUpload();
  });

  afterAll(async () => {
    await api.reset();
    await api.close();
  });

  async function startTwoPartUpload(): Promise<string> {
    const upload = await api.startUpload(tokenA, PART_SIZE + LAST_PART_SIZE);
    return upload.public_id;
  }

  async function sendBothParts(id: string): Promise<void> {
    await api.sendPart(tokenA, id, 1, PART_SIZE);
    await api.sendPart(tokenA, id, 2, LAST_PART_SIZE);
  }

  function cancel(token: string | null, id = publicId) {
    return api.call('delete', `/videos/${id}/upload`, token);
  }

  function complete(id = publicId) {
    return api.call('post', `/videos/${id}/upload/complete`, tokenA);
  }

  it('1.1 removes-draft-and-parts', async () => {
    await api.sendPart(tokenA, publicId, 1, PART_SIZE);
    const video = (await api.findVideo(publicId))!;

    const res = await cancel(tokenA).expect(204);

    expect(res.text).toBe('');
    const parts = await api
      .call('get', `/videos/${publicId}/upload/parts`, tokenA)
      .expect(404);
    expect(errorOf(parts)).toBe('VIDEO_NOT_FOUND');
    await expect(
      api.storage.listParts(originalVideoObject(video.id), video.upload_id!),
    ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
  });

  it('1.2 rejects-video-outside-draft', async () => {
    await sendBothParts(publicId);
    await complete().expect(202);

    const res = await cancel(tokenA).expect(409);

    expect(errorOf(res)).toBe('UPLOAD_NOT_IN_PROGRESS');
    const video = (await api.findVideo(publicId))!;
    expect(video.status).toBe(VideoStatus.PROCESSING);
    expect(await api.storage.getObjectSize(originalVideoObject(video.id))).toBe(
      PART_SIZE + LAST_PART_SIZE,
    );
  });

  it('1.3 hides-video-from-non-owner', async () => {
    await api.sendPart(tokenA, publicId, 1, PART_SIZE);
    const tokenB = await api.login('bia@example.com');

    const res = await cancel(tokenB).expect(404);

    expect(errorOf(res)).toBe('VIDEO_NOT_FOUND');
    await cancel(null).expect(401);
    const video = (await api.findVideo(publicId))!;
    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(
      await api.storage.listParts(
        originalVideoObject(video.id),
        video.upload_id!,
      ),
    ).toHaveLength(1);
  });

  it('1.4 survives-race-with-completion', async () => {
    for (let round = 0; round < 10; round++) {
      const id = await startTwoPartUpload();
      await sendBothParts(id);
      const { id: videoId } = (await api.findVideo(id))!;

      const [cancelled, completed] = await Promise.all([
        cancel(tokenA, id),
        complete(id),
      ]);

      expect([204, 404, 409]).toContain(cancelled.status);
      expect([202, 404, 409]).toContain(completed.status);
      const video = await api.findVideo(id);
      if (video) {
        expect(video.status).toBe(VideoStatus.PROCESSING);
        expect(
          await api.storage.getObjectSize(originalVideoObject(videoId)),
        ).toBe(PART_SIZE + LAST_PART_SIZE);
      }
    }
  }, 30_000);
});
