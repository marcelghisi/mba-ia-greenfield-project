import request from 'supertest';
import type { StartUploadResponseDto } from '../src/videos/dto/start-upload-response.dto';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { VideosE2eApp } from './support/videos-e2e-app';

const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_BODY = {
  filename: 'minhas.ferias.mp4',
  content_type: 'video/mp4',
  size_bytes: 20 * 1024 ** 2,
};

function bodyOf(res: request.Response): StartUploadResponseDto {
  return res.body as StartUploadResponseDto;
}

function errorOf(res: request.Response): string {
  return (res.body as { error: string }).error;
}

function startUpload(
  target: VideosE2eApp,
  token: string | null,
  body: object = VALID_BODY,
): request.Test {
  const call = request(target.app.getHttpServer()).post('/videos').send(body);
  return token ? call.set('Authorization', `Bearer ${token}`) : call;
}

describe('videos-start-upload', () => {
  // 1. POST /videos
  let api: VideosE2eApp;
  // 2. POST /videos com storage indisponível
  let offlineApi: VideosE2eApp;
  let tokenA: string;

  beforeAll(async () => {
    api = await VideosE2eApp.create();
    await api.storage.ensureBuckets();
    offlineApi = await VideosE2eApp.create({ endpoint: 'http://127.0.0.1:1' });
  });

  beforeEach(async () => {
    await api.reset();
    tokenA = await api.login('ana@example.com');
  });

  afterAll(async () => {
    await api.close();
    await offlineApi.close();
  });

  it('1.1 creates-draft-with-unique-url', async () => {
    const res = await startUpload(api, tokenA, {
      ...VALID_BODY,
      title: 'Praia',
    }).expect(201);

    const body = bodyOf(res);
    expect(body).toEqual({
      public_id: expect.stringMatching(/^[A-Za-z0-9_-]{11}$/) as string,
      url: expect.stringMatching(
        new RegExp(`/videos/${body.public_id}$`),
      ) as string,
      title: 'Praia',
      status: VideoStatus.DRAFT,
      part_size_bytes: 16_777_216,
      part_count: 2,
      upload_expires_at: expect.any(String) as string,
    });
    const lifetime = new Date(body.upload_expires_at).getTime() - Date.now();
    expect(Math.abs(lifetime - DAY_MS)).toBeLessThan(10_000);

    const videos = await api.videos.find({
      relations: { channel: { user: true } },
    });
    expect(videos).toHaveLength(1);
    expect(videos[0].status).toBe(VideoStatus.DRAFT);
    expect(videos[0].channel.user.email).toBe('ana@example.com');
    expect((await api.findVideo(body.public_id))?.upload_id).toBeTruthy();
  });

  it('1.2 accepts-10gib-limit', async () => {
    const res = await startUpload(api, tokenA, {
      ...VALID_BODY,
      size_bytes: 10_737_418_240,
    }).expect(201);

    expect(bodyOf(res).part_count).toBe(640);
  });

  it('1.3 rejects-invalid-body', async () => {
    for (const invalid of [
      { size_bytes: 10_737_418_241 },
      { content_type: 'video/quicktime' },
    ]) {
      const res = await startUpload(api, tokenA, {
        ...VALID_BODY,
        ...invalid,
      }).expect(400);
      expect(errorOf(res)).toBe('VALIDATION_ERROR');
    }
    expect(await api.videos.count()).toBe(0);
  });

  it('1.4 defaults-title-to-filename', async () => {
    const res = await startUpload(api, tokenA).expect(201);

    expect(bodyOf(res).title).toBe('minhas.ferias');
  });

  it('1.5 rejects-anonymous', async () => {
    await startUpload(api, null).expect(401);

    expect(await api.videos.count()).toBe(0);
  });

  it('1.6 limits-requests-per-user', async () => {
    const tokenB = await api.login('bia@example.com');

    for (let call = 1; call <= 60; call++) {
      await startUpload(api, tokenA).expect(201);
    }
    await startUpload(api, tokenA).expect(429);

    await startUpload(api, tokenB).expect(201);
  }, 20_000);

  it('2.1 removes-draft-when-storage-is-down', async () => {
    const res = await startUpload(offlineApi, tokenA).expect(503);

    expect(errorOf(res)).toBe('STORAGE_UNAVAILABLE');
    expect(await api.videos.count()).toBe(0);
  });
});
