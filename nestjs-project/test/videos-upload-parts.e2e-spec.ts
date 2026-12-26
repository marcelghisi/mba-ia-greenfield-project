import type { ListPartsResponseDto } from '../src/videos/dto/list-parts-response.dto';
import type { SignPartsResponseDto } from '../src/videos/dto/sign-parts-response.dto';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { errorOf, VideosE2eApp } from './support/videos-e2e-app';

const PART_SIZE = 16_777_216;
const LAST_PART_SIZE = 10;

function range(length: number): number[] {
  return Array.from({ length }, (_, index) => index + 1);
}

describe('videos-upload-parts', () => {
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
    const upload = await api.startUpload(tokenA, PART_SIZE + LAST_PART_SIZE);
    publicId = upload.public_id;
  });

  afterAll(async () => {
    await api.close();
  });

  function signParts(partNumbers: number[], token: string | null, id: string) {
    return api
      .call('post', `/videos/${id}/upload/part-urls`, token)
      .send({ part_numbers: partNumbers });
  }

  function listParts(token: string | null, id: string) {
    return api.call('get', `/videos/${id}/upload/parts`, token);
  }

  async function sendPart(partNumber: number, size: number): Promise<void> {
    const res = await signParts([partNumber], tokenA, publicId).expect(200);
    const { parts } = res.body as SignPartsResponseDto;
    const stored = await fetch(parts[0].url, {
      method: 'PUT',
      body: new Uint8Array(size),
    });
    expect(stored.status).toBe(200);
  }

  // 1. POST /videos/:publicId/upload/part-urls
  it('1.1 signs-requested-parts', async () => {
    const res = await signParts([1, 2], tokenA, publicId).expect(200);

    const { parts, expires_in } = res.body as SignPartsResponseDto;
    expect(expires_in).toBe(3600);
    expect(parts.map((part) => part.part_number)).toEqual([1, 2]);
    const stored = await fetch(parts[0].url, {
      method: 'PUT',
      body: new Uint8Array(PART_SIZE),
    });
    expect(stored.status).toBe(200);
  });

  it('1.2 accepts-100-parts-per-batch', async () => {
    const { public_id } = await api.startUpload(tokenA, 10 * 1024 ** 3);

    const res = await signParts(range(100), tokenA, public_id).expect(200);

    const { parts } = res.body as SignPartsResponseDto;
    expect(new Set(parts.map((part) => part.url)).size).toBe(100);
  });

  it('1.3 rejects-invalid-batches', async () => {
    for (const invalid of [range(101), [1, 1], []]) {
      const res = await signParts(invalid, tokenA, publicId).expect(400);
      expect(errorOf(res)).toBe('VALIDATION_ERROR');
    }
  });

  it('1.4 rejects-part-above-count', async () => {
    const res = await signParts([3], tokenA, publicId).expect(400);

    expect(errorOf(res)).toBe('INVALID_PART_NUMBER');
  });

  // 2. GET /videos/:publicId/upload/parts
  it('2.1 lists-only-received-parts', async () => {
    await sendPart(1, PART_SIZE);
    const interrupted = await listParts(tokenA, publicId).expect(200);
    expect(interrupted.body).toEqual({
      part_size_bytes: PART_SIZE,
      part_count: 2,
      uploaded_parts: [{ part_number: 1, size_bytes: PART_SIZE }],
    });

    await sendPart(2, LAST_PART_SIZE);
    const complete = await listParts(tokenA, publicId).expect(200);
    expect((complete.body as ListPartsResponseDto).uploaded_parts).toEqual([
      { part_number: 1, size_bytes: PART_SIZE },
      { part_number: 2, size_bytes: LAST_PART_SIZE },
    ]);
  });

  // 3. Acesso e status das duas rotas
  it('3.1 hides-video-from-non-owner', async () => {
    const tokenB = await api.login('bia@example.com');

    for (const res of [
      await signParts([1], tokenB, publicId).expect(404),
      await listParts(tokenB, publicId).expect(404),
      await signParts([1], tokenA, 'inexistente').expect(404),
      await listParts(tokenA, 'inexistente').expect(404),
    ]) {
      expect(errorOf(res)).toBe('VIDEO_NOT_FOUND');
    }
    await signParts([1], null, publicId).expect(401);
    await listParts(null, publicId).expect(401);
  });

  it('3.2 rejects-video-outside-draft', async () => {
    await api.videos.update(
      { public_id: publicId },
      { status: VideoStatus.PROCESSING },
    );

    for (const res of [
      await signParts([1], tokenA, publicId).expect(409),
      await listParts(tokenA, publicId).expect(409),
    ]) {
      expect(errorOf(res)).toBe('UPLOAD_NOT_IN_PROGRESS');
    }
  });
});
