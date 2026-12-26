import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { type Queue, Worker } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import queueConfig from '../../config/queue.config';
import storageConfig from '../../config/storage.config';
import { MultipartUploadNotFoundError } from '../../storage/storage.exceptions';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { saveVideo } from '../../test/video-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from '../entities/video.entity';
import { originalVideoObject } from '../video-objects.util';
import { PROCESS_VIDEO_JOB, VIDEOS_QUEUE } from '../videos.constants';
import { VideoMaintenanceModule } from './video-maintenance.module';
import { VideoMaintenanceService } from './video-maintenance.service';

const ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ago = (milliseconds: number) => new Date(Date.now() - milliseconds);

describe('VideoMaintenanceService (integration)', () => {
  let module: TestingModule;
  let service: VideoMaintenanceService;
  let storage: StorageService;
  let dataSource: DataSource;
  let queue: Queue;

  beforeAll(async () => {
    // why: compile without init, so no consumer takes the published jobs.
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ENTITIES).options),
        VideoMaintenanceModule,
      ],
    }).compile();
    service = module.get(VideoMaintenanceService);
    storage = module.get(StorageService, { strict: false });
    dataSource = module.get(DataSource);
    queue = module.get<Queue>(getQueueToken(VIDEOS_QUEUE), { strict: false });
    // hazard: obliterate below erases the whole queue under this prefix.
    expect(queue.opts.prefix).toBe('test');
    await storage.ensureBuckets();
  });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    await module.close();
  });

  const reload = (id: string) =>
    dataSource.getRepository(Video).findOneBy({ id });

  const saveStuckVideo = (minutes = 16) =>
    saveVideo(dataSource, { processing_started_at: ago(minutes * MINUTE) });

  const addJob = (id: string, options = {}) =>
    queue.add(PROCESS_VIDEO_JOB, { videoId: id }, { jobId: id, ...options });

  /** Runs the queue once with a processor given by the test. */
  async function runWorker(
    processor: () => Promise<void>,
    whileActive?: () => Promise<void>,
  ): Promise<void> {
    const { host, port, prefix } = queueConfig();
    const worker = new Worker(VIDEOS_QUEUE, processor, {
      connection: { host, port },
      prefix,
    });
    try {
      await new Promise((resolve) =>
        worker.once(whileActive ? 'active' : 'failed', resolve),
      );
      await whileActive?.();
    } finally {
      await worker.close();
    }
  }

  describe('reconcile', () => {
    it('should publish again a stuck video without a job', async () => {
      const video = await saveStuckVideo();

      await service.reconcile();

      expect((await queue.getJobs()).map((job) => job.id)).toEqual([video.id]);
      expect((await reload(video.id))?.status).toBe(VideoStatus.PROCESSING);
    });

    it('should wait 15 minutes before acting', async () => {
      await saveStuckVideo(14);

      await service.reconcile();

      expect(await queue.getJobs()).toEqual([]);
    });

    it.each([
      ['waiting', {}],
      ['delayed', { delay: HOUR }],
    ])('should leave alone a video whose job is %s', async (state, options) => {
      const video = await saveStuckVideo();
      const job = await addJob(video.id, options);
      const before = await reload(video.id);

      await service.reconcile();

      expect(await job.getState()).toBe(state);
      expect(await queue.getJobs()).toHaveLength(1);
      expect(await reload(video.id)).toEqual(before);
    });

    it('should leave alone a video being processed right now', async () => {
      const video = await saveStuckVideo();
      const job = await addJob(video.id);
      let finish = () => {};
      const work = new Promise<void>((resolve) => (finish = resolve));

      await runWorker(
        () => work,
        async () => {
          await service.reconcile();

          expect(await job.getState()).toBe('active');
          expect((await reload(video.id))?.status).toBe(VideoStatus.PROCESSING);
          finish();
        },
      );
    });

    it('should fail a video whose job has no attempts left', async () => {
      const video = await saveStuckVideo();
      await addJob(video.id);
      await runWorker(() => Promise.reject(new Error('attempt failed')));

      await service.reconcile();

      expect(await reload(video.id)).toMatchObject({
        status: VideoStatus.FAILED,
        failure_reason: 'PROCESSING_FAILED',
      });
    });
  });

  describe('cleanupAbandoned', () => {
    async function saveDraft(hours: number) {
      const video = await saveVideo(dataSource, {
        status: VideoStatus.DRAFT,
        created_at: ago(hours * HOUR),
      });
      const object = originalVideoObject(video.id);
      const uploadId = await storage.createMultipartUpload(object, 'video/mp4');
      await dataSource
        .getRepository(Video)
        .update(video.id, { upload_id: uploadId });
      const url = await storage.getPartUploadUrl(object, uploadId, 1, 60);
      await fetch(url, { method: 'PUT', body: 'abcde' });
      return { id: video.id, object, uploadId };
    }

    it('should remove only drafts older than 24 hours, with their parts', async () => {
      const abandoned = await saveDraft(25);
      const recent = await saveDraft(23);
      const ready = await saveVideo(dataSource, {
        status: VideoStatus.READY,
        created_at: ago(48 * HOUR),
      });

      await service.cleanupAbandoned();

      expect(await reload(abandoned.id)).toBeNull();
      await expect(
        storage.listParts(abandoned.object, abandoned.uploadId),
      ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
      expect(await reload(recent.id)).not.toBeNull();
      expect(
        await storage.listParts(recent.object, recent.uploadId),
      ).toHaveLength(1);
      expect(await reload(ready.id)).not.toBeNull();
      await storage.abortMultipartUpload(recent.object, recent.uploadId);
    });
  });
});
