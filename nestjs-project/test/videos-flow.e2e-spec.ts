import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getQueueToken } from '@nestjs/bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { generateVideo } from '../src/test/media-fixtures';
import type { ListPartsResponseDto } from '../src/videos/dto/list-parts-response.dto';
import type { VideoResponseDto } from '../src/videos/dto/video-response.dto';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { VIDEOS_MAINTENANCE_QUEUE } from '../src/videos/videos.constants';
import { WorkerModule } from '../src/worker.module';
import { VideosE2eApp } from './support/videos-e2e-app';

// why: random noise barely compresses, so six seconds fill several parts.
const HEAVY_VIDEO = [
  ...['-s', '1280x720', '-vf', 'noise=alls=100:allf=t'],
  ...['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '1'],
  ...['-pix_fmt', 'yuv420p'],
];

describe('videos-flow', () => {
  let api: VideosE2eApp;
  let worker: TestingModule;
  let content: Buffer<ArrayBuffer>;

  beforeAll(async () => {
    const directory = mkdtempSync(join(tmpdir(), 'flow-'));
    generateVideo(join(directory, 'video.mp4'), {
      codecArgs: HEAVY_VIDEO,
      seconds: 6,
    });
    content = Buffer.from(readFileSync(join(directory, 'video.mp4')));
    rmSync(directory, { recursive: true });

    api = await VideosE2eApp.create();
    await api.storage.ensureBuckets();
    await api.reset();
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();
  });

  afterAll(async () => {
    const maintenance = worker.get<Queue>(
      getQueueToken(VIDEOS_MAINTENANCE_QUEUE),
      { strict: false },
    );
    // hazard: obliterate erases the whole queue under this prefix.
    expect(maintenance.opts.prefix).toBe('test');
    await maintenance.obliterate({ force: true });
    await worker.close();
    await api.reset();
    await api.close();
  });

  /** Starts sending a part and drops the connection halfway. */
  async function dropConnection(url: string, part: Buffer): Promise<void> {
    await new Promise<void>((resolve) => {
      const upload = httpRequest(url, {
        method: 'PUT',
        headers: { 'Content-Length': part.length },
      });
      upload.on('error', () => resolve());
      upload.on('close', () => resolve());
      upload.write(part.subarray(0, part.length / 2), () => upload.destroy());
    });
  }

  async function waitUntilProcessed(
    publicId: string,
    token: string,
  ): Promise<VideoResponseDto> {
    for (let attempt = 0; attempt < 40; attempt++) {
      const res = await api.call('get', `/videos/${publicId}`, token);
      const video = res.body as VideoResponseDto;
      if (video.status !== VideoStatus.PROCESSING) return video;
      await sleep(250);
    }
    throw new Error('Video was not processed in time');
  }

  it('should take a video from an interrupted upload to playback and download', async () => {
    const token = await api.login('ana@example.com');
    const upload = await api.startUpload(token, content.length);
    const { public_id: publicId, part_count, part_size_bytes } = upload;
    expect(part_count).toBeGreaterThan(2);
    const partOf = (partNumber: number) =>
      content.subarray(
        (partNumber - 1) * part_size_bytes,
        partNumber * part_size_bytes,
      );

    await api.sendPart(token, publicId, 1, partOf(1));
    const signed = await api.signParts(token, publicId, [2]);
    await dropConnection(signed.parts[0].url, partOf(2));

    const progress = await api
      .call('get', `/videos/${publicId}/upload/parts`, token)
      .expect(200);
    const received = (progress.body as ListPartsResponseDto).uploaded_parts.map(
      (part) => part.part_number,
    );
    expect(received).toEqual([1]);

    for (let part = 1; part <= part_count; part++) {
      if (received.includes(part)) continue;
      await api.sendPart(token, publicId, part, partOf(part));
    }
    await api
      .call('post', `/videos/${publicId}/upload/complete`, token)
      .expect(202);

    expect(await waitUntilProcessed(publicId, token)).toMatchObject({
      status: VideoStatus.READY,
      failure_reason: null,
      width: 1280,
      height: 720,
    });

    const anonymous = await api
      .call('get', `/videos/${publicId}`, null)
      .expect(200);
    const { duration_seconds, thumbnail_url } =
      anonymous.body as VideoResponseDto;
    expect(duration_seconds).toBeCloseTo(6, 1);
    expect((await fetch(thumbnail_url!)).status).toBe(200);

    const stream = await api
      .call('get', `/videos/${publicId}/stream`, null)
      .expect(302);
    const chunk = await fetch(stream.headers.location, {
      headers: { Range: 'bytes=20000000-20000999' },
    });
    expect(chunk.status).toBe(206);
    expect(
      content
        .subarray(20_000_000, 20_001_000)
        .equals(Buffer.from(await chunk.arrayBuffer())),
    ).toBe(true);

    const download = await api
      .call('get', `/videos/${publicId}/download`, null)
      .expect(302);
    const file = await fetch(download.headers.location);
    // why: equals avoids a diff of millions of bytes if this ever fails.
    expect(content.equals(Buffer.from(await file.arrayBuffer()))).toBe(true);
  }, 40_000);
});
