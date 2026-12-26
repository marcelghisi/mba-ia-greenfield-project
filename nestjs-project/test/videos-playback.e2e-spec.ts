import { randomBytes } from 'node:crypto';
import storageConfig from '../src/config/storage.config';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { originalVideoObject } from '../src/videos/video-objects.util';
import { errorOf, VideosE2eApp } from './support/videos-e2e-app';

const OWNER = 'ana@example.com';
const FILENAME = 'férias na praia.mp4';
const CONTENT = randomBytes(1000);
const READY_ID = 'ready000001';
const UNREADY = {
  draft000001: VideoStatus.DRAFT,
  process0001: VideoStatus.PROCESSING,
  failed00001: VideoStatus.FAILED,
};
const ROUTES = ['stream', 'download'];

describe('videos-playback', () => {
  let api: VideosE2eApp;
  let tokenA: string;

  beforeAll(async () => {
    api = await VideosE2eApp.create();
    await api.storage.ensureBuckets();
  });

  beforeEach(async () => {
    await api.reset();
    tokenA = await api.login(OWNER);
    for (const [public_id, status] of Object.entries(UNREADY)) {
      await api.insertVideo(OWNER, { public_id, status });
    }
    const ready = await api.insertVideo(OWNER, {
      public_id: READY_ID,
      status: VideoStatus.READY,
      original_filename: FILENAME,
      size_bytes: CONTENT.length,
    });
    await api.storage.putObject(
      originalVideoObject(ready.id),
      CONTENT,
      'video/mp4',
    );
  });

  afterAll(async () => {
    await api.reset();
    await api.close();
  });

  function play(route: string, publicId: string, token: string | null) {
    return api.call('get', `/videos/${publicId}/${route}`, token);
  }

  async function redirectOf(route: string): Promise<URL> {
    const res = await play(route, READY_ID, null).expect(302);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toBe('');
    const location = new URL(res.headers.location);
    expect(location.origin).toBe(
      new URL(storageConfig().publicEndpoint).origin,
    );
    return location;
  }

  // 1. GET /videos/:publicId/stream
  it('1.1 redirects-and-serves-range', async () => {
    const location = await redirectOf('stream');
    expect(location.searchParams.get('X-Amz-Expires')).toBe('21600');

    const chunk = await fetch(location, { headers: { Range: 'bytes=0-99' } });

    expect(chunk.status).toBe(206);
    expect(chunk.headers.get('content-range')).toBe('bytes 0-99/1000');
    const bytes = Buffer.from(await chunk.arrayBuffer());
    expect(bytes.equals(CONTENT.subarray(0, 100))).toBe(true);
  });

  // 2. GET /videos/:publicId/download
  it('2.1 redirects-to-attachment', async () => {
    const location = await redirectOf('download');
    expect(location.searchParams.get('X-Amz-Expires')).toBe('3600');

    const file = await fetch(location);

    const disposition = file.headers.get('content-disposition')!;
    expect(disposition).toMatch(/^attachment;/);
    expect(disposition).toContain(
      `filename*=UTF-8''${encodeURIComponent(FILENAME)}`,
    );
    const bytes = Buffer.from(await file.arrayBuffer());
    expect(bytes.equals(CONTENT)).toBe(true);
  });

  // 3. Acesso das duas rotas
  it('3.1 hides-unready-video-from-others', async () => {
    const tokenB = await api.login('bia@example.com');

    for (const route of ROUTES) {
      for (const publicId of Object.keys(UNREADY)) {
        for (const token of [null, tokenB]) {
          const res = await play(route, publicId, token).expect(404);
          expect(errorOf(res)).toBe('VIDEO_NOT_FOUND');
        }
      }
    }
  });

  it('3.2 returns-conflict-to-owner-when-not-ready', async () => {
    for (const route of ROUTES) {
      for (const publicId of Object.keys(UNREADY)) {
        const res = await play(route, publicId, tokenA).expect(409);
        expect(errorOf(res)).toBe('VIDEO_NOT_READY');
      }
    }
  });

  it('3.3 rejects-invalid-token', async () => {
    for (const route of ROUTES) {
      await play(route, READY_ID, 'not-a-jwt').expect(401);
    }
  });
});
