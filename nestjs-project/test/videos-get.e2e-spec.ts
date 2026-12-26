import type { VideoResponseDto } from '../src/videos/dto/video-response.dto';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';
import {
  originalVideoObject,
  thumbnailObject,
} from '../src/videos/video-objects.util';
import { errorOf, VideosE2eApp } from './support/videos-e2e-app';

const OWNER = 'ana@example.com';
const PUBLIC_IDS = {
  [VideoStatus.DRAFT]: 'draft000001',
  [VideoStatus.PROCESSING]: 'process0001',
  [VideoStatus.READY]: 'ready000001',
  [VideoStatus.FAILED]: 'failed00001',
};
const UNREADY = [VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.FAILED];
const OPEN_UPLOAD_ID = 'open-upload-id';

describe('videos-get', () => {
  // 1. GET /videos/:publicId
  let api: VideosE2eApp;
  let tokenA: string;
  let videos: Record<VideoStatus, Video>;

  beforeAll(async () => {
    api = await VideosE2eApp.create();
    await api.storage.ensureBuckets();
  });

  beforeEach(async () => {
    await api.reset();
    tokenA = await api.login(OWNER);
    const insert = (status: VideoStatus, data: Partial<Video> = {}) =>
      api.insertVideo(OWNER, {
        ...data,
        status,
        public_id: PUBLIC_IDS[status],
      });
    videos = {
      draft: await insert(VideoStatus.DRAFT, { upload_id: OPEN_UPLOAD_ID }),
      processing: await insert(VideoStatus.PROCESSING),
      ready: await insert(VideoStatus.READY, {
        duration_seconds: 12.5,
        width: 1280,
        height: 720,
      }),
      failed: await insert(VideoStatus.FAILED, {
        failure_reason: 'INVALID_MEDIA',
      }),
    };
    await api.storage.putObject(
      originalVideoObject(videos.ready.id),
      Buffer.from('video'),
      'video/mp4',
    );
    await api.storage.putObject(
      thumbnailObject(videos.ready.id),
      Buffer.from('jpeg'),
      'image/jpeg',
    );
  });

  afterAll(async () => {
    await api.reset();
    await api.close();
  });

  function getVideo(publicId: string, token: string | null) {
    return api.call('get', `/videos/${publicId}`, token);
  }

  it('1.1 returns-ready-video-to-anonymous', async () => {
    const res = await getVideo(PUBLIC_IDS.ready, null).expect(200);

    const body = res.body as VideoResponseDto;
    expect(body).toMatchObject({
      status: VideoStatus.READY,
      duration_seconds: 12.5,
      width: 1280,
      height: 720,
    });
    expect(body.url.endsWith(`/videos/${PUBLIC_IDS.ready}`)).toBe(true);
    const thumbnail = await fetch(body.thumbnail_url!);
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');
  });

  it('1.2 hides-unready-video-from-others', async () => {
    const tokenB = await api.login('bia@example.com');
    const missing = await getVideo('inexistente', null).expect(404);
    expect(errorOf(missing)).toBe('VIDEO_NOT_FOUND');

    for (const status of UNREADY) {
      for (const token of [null, tokenB]) {
        const res = await getVideo(PUBLIC_IDS[status], token).expect(404);
        expect(res.body).toEqual(missing.body);
      }
    }
  });

  it('1.3 returns-any-status-to-owner', async () => {
    for (const status of Object.values(VideoStatus)) {
      const res = await getVideo(PUBLIC_IDS[status], tokenA).expect(200);

      const body = res.body as VideoResponseDto;
      expect(body.status).toBe(status);
      expect(body.thumbnail_url === null).toBe(status !== VideoStatus.READY);
    }
  });

  it('1.4 returns-failure-reason-to-owner', async () => {
    const res = await getVideo(PUBLIC_IDS.failed, tokenA).expect(200);

    expect((res.body as VideoResponseDto).failure_reason).toBe('INVALID_MEDIA');
  });

  it('1.5 never-exposes-internal-fields', async () => {
    for (const status of Object.values(VideoStatus)) {
      const res = await getVideo(PUBLIC_IDS[status], tokenA).expect(200);

      const { thumbnail_url, ...rest } = res.body as VideoResponseDto;
      expect(Object.keys(res.body as object).sort()).toEqual([
        'created_at',
        'duration_seconds',
        'failure_reason',
        'height',
        'public_id',
        'size_bytes',
        'status',
        'thumbnail_url',
        'title',
        'url',
        'width',
      ]);
      // why: the signed thumbnail address carries the object key, which TD-04
      // builds from the id; no other value may reveal it.
      expect(JSON.stringify(rest)).not.toContain(videos[status].id);
      expect(res.text).not.toContain(OPEN_UPLOAD_ID);
      expect(thumbnail_url ?? '').not.toContain('/original');
    }
  });

  it('1.6 rejects-invalid-token', async () => {
    await getVideo(PUBLIC_IDS.ready, 'not-a-jwt').expect(401);
  });
});
