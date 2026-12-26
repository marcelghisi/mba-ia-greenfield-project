import { setTimeout as sleep } from 'node:timers/promises';
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import queueConfig from '../../config/queue.config';
import storageConfig from '../../config/storage.config';
import {
  PermanentMediaError,
  TemporaryMediaError,
} from '../../media/media.errors';
import { MediaService } from '../../media/media.service';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { saveVideo } from '../../test/video-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from '../entities/video.entity';
import type { ProcessVideoPayload } from '../video-queue.service';
import { PROCESS_VIDEO_JOB, VIDEOS_QUEUE } from '../videos.constants';
import { VideoProcessingModule } from './video-processing.module';

const ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const METADATA = {
  durationSeconds: 10,
  width: 320,
  height: 240,
  videoCodec: 'h264',
  audioCodec: null,
};

describe('VideoProcessor (integration)', () => {
  const media = { probe: jest.fn(), thumbnail: jest.fn() };
  const storage = { getInternalReadUrl: jest.fn(), putObject: jest.fn() };
  let module: TestingModule;
  let queue: Queue<ProcessVideoPayload>;
  let dataSource: DataSource;
  let video: Video;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ENTITIES).options),
        VideoProcessingModule,
      ],
    })
      .overrideProvider(MediaService)
      .useValue(media)
      .overrideProvider(StorageService)
      .useValue(storage)
      .compile();
    queue = module.get<Queue<ProcessVideoPayload>>(
      getQueueToken(VIDEOS_QUEUE),
      { strict: false },
    );
    // hazard: obliterate below erases the whole queue under this prefix.
    expect(queue.opts.prefix).toBe('test');
    await queue.obliterate({ force: true });
    dataSource = module.get(DataSource);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    // why: only init starts the worker; compile alone does not.
    await module.init();
  });

  beforeEach(async () => {
    media.probe.mockReset().mockResolvedValue(METADATA);
    media.thumbnail.mockReset().mockResolvedValue(Buffer.from('jpeg'));
    await cleanAllTables(dataSource);
    video = await saveVideo(dataSource);
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    await module.close();
    jest.restoreAllMocks();
  });

  const reload = () =>
    dataSource.getRepository(Video).findOneByOrFail({ id: video.id });

  // why: the real 10s backoff is covered by VideoQueueService; here it would
  // only make the suite slow.
  function publish() {
    return queue.add(
      PROCESS_VIDEO_JOB,
      { videoId: video.id },
      {
        jobId: video.id,
        attempts: 3,
        backoff: { type: 'exponential', delay: 20 },
        removeOnComplete: true,
      },
    );
  }

  async function waitUntilProcessed(): Promise<Video> {
    for (let attempt = 0; attempt < 200; attempt++) {
      const current = await reload();
      if (current.status !== VideoStatus.PROCESSING) return current;
      await sleep(20);
    }
    throw new Error('Video was not processed in time');
  }

  it('should take a valid video to ready', async () => {
    await publish();

    expect((await waitUntilProcessed()).status).toBe(VideoStatus.READY);
    expect(media.probe).toHaveBeenCalledTimes(1);
  });

  it('should fail an invalid file on the first attempt', async () => {
    media.probe.mockRejectedValue(
      new PermanentMediaError('INVALID_MEDIA', 'no video stream'),
    );

    const job = await publish();

    expect(await waitUntilProcessed()).toMatchObject({
      status: VideoStatus.FAILED,
      failure_reason: 'INVALID_MEDIA',
    });
    // why: gives a wrong retry time to happen, and the final event time to
    // overwrite the reason if it ever could.
    await sleep(200);
    expect(await job.getState()).toBe('failed');
    expect(media.probe).toHaveBeenCalledTimes(1);
    expect((await reload()).failure_reason).toBe('INVALID_MEDIA');
  });

  it('should recover from temporary failures without passing by failed', async () => {
    const statuses: VideoStatus[] = [];
    media.probe.mockImplementation(async () => {
      statuses.push((await reload()).status);
      if (statuses.length < 3) throw new TemporaryMediaError('network');
      return METADATA;
    });

    await publish();

    expect(await waitUntilProcessed()).toMatchObject({
      status: VideoStatus.READY,
      failure_reason: null,
    });
    expect(statuses).toEqual(Array(3).fill(VideoStatus.PROCESSING));
  });

  it('should give up after three temporary failures', async () => {
    media.probe.mockRejectedValue(new TemporaryMediaError('network'));

    await publish();

    expect(await waitUntilProcessed()).toMatchObject({
      status: VideoStatus.FAILED,
      failure_reason: 'PROCESSING_FAILED',
    });
    expect(media.probe).toHaveBeenCalledTimes(3);
  });

  it('should fail a video whose job stalled beyond the limit', async () => {
    await queue.pause();
    await publish();
    // why: this is the mark BullMQ leaves on a job that stalled too often;
    // writing it avoids waiting a minute for two real stalls.
    const { host, port } = queueConfig();
    const client = new Redis({ host, port });
    await client.hset(
      queue.toKey(video.id),
      'defa',
      'job stalled more than allowable limit',
    );
    await client.quit();
    await queue.resume();

    expect(await waitUntilProcessed()).toMatchObject({
      status: VideoStatus.FAILED,
      failure_reason: 'PROCESSING_FAILED',
    });
    expect(media.probe).not.toHaveBeenCalled();
  });
});
