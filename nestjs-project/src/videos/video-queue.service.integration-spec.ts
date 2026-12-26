import { randomUUID } from 'node:crypto';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { Queue, Worker } from 'bullmq';
import queueConfig from '../config/queue.config';
import { QueueModule } from '../queue/queue.module';
import {
  type ProcessVideoPayload,
  VideoQueueService,
} from './video-queue.service';
import { PROCESS_VIDEO_JOB, VIDEOS_QUEUE } from './videos.constants';

async function createModule(
  overrides: Partial<ConfigType<typeof queueConfig>> = {},
): Promise<TestingModule> {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
      QueueModule,
      BullModule.registerQueue({ name: VIDEOS_QUEUE }),
    ],
    providers: [VideoQueueService],
  })
    .overrideProvider(queueConfig.KEY)
    .useValue({ ...queueConfig(), ...overrides })
    .compile();
}

describe('VideoQueueService (integration)', () => {
  let module: TestingModule;
  let service: VideoQueueService;
  let queue: Queue<ProcessVideoPayload>;

  beforeAll(async () => {
    module = await createModule();
    service = module.get(VideoQueueService);
    queue = module.get<Queue<ProcessVideoPayload>>(getQueueToken(VIDEOS_QUEUE));
    // hazard: obliterate below erases the whole queue under this prefix.
    expect(queue.opts.prefix).toBe('test');
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  async function failOneAttempt(): Promise<void> {
    const { host, port, prefix } = queueConfig();
    const worker = new Worker(
      VIDEOS_QUEUE,
      () => Promise.reject(new Error('attempt failed')),
      { connection: { host, port }, prefix },
    );
    try {
      await new Promise<void>((resolve) => {
        worker.once('failed', () => resolve());
      });
    } finally {
      await worker.close();
    }
  }

  it('should keep a single job when the same video is published twice', async () => {
    const videoId = randomUUID();

    await service.publishProcessing(videoId);
    await service.publishProcessing(videoId);

    const jobs = await queue.getJobs();
    expect(jobs.map(({ id, name, data }) => ({ id, name, data }))).toEqual([
      { id: videoId, name: PROCESS_VIDEO_JOB, data: { videoId } },
    ]);
  });

  it('should publish with retries and keep only failed jobs', async () => {
    const videoId = randomUUID();

    await service.publishProcessing(videoId);

    const job = await queue.getJob(videoId);
    expect(job?.opts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: true,
      removeOnFail: { age: 604_800 },
    });
  });

  it('should report a video without a job as missing', async () => {
    expect(await service.getJobSituation(randomUUID())).toBe('missing');
  });

  it('should report a waiting job as in progress', async () => {
    const videoId = randomUUID();
    await service.publishProcessing(videoId);

    expect(await service.getJobSituation(videoId)).toBe('in_progress');
  });

  it('should report a job scheduled for another attempt as in progress', async () => {
    const videoId = randomUUID();
    await service.publishProcessing(videoId);

    await failOneAttempt();

    expect(await queue.getJobState(videoId)).toBe('delayed');
    expect(await service.getJobSituation(videoId)).toBe('in_progress');
  });

  it('should report a job without attempts left as exhausted', async () => {
    const videoId = randomUUID();
    await queue.add(
      PROCESS_VIDEO_JOB,
      { videoId },
      { jobId: videoId, attempts: 1 },
    );

    await failOneAttempt();

    expect(await service.getJobSituation(videoId)).toBe('exhausted');
  });

  it('should reject within seconds when Redis is unreachable', async () => {
    const logError = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
    const offline = await createModule({ host: '127.0.0.1', port: 1 });
    const startedAt = Date.now();

    await expect(
      offline.get(VideoQueueService).publishProcessing(randomUUID()),
    ).rejects.toThrow();

    expect(Date.now() - startedAt).toBeLessThan(4_000);
    expect(logError).toHaveBeenCalled();
    await offline.close();
    logError.mockRestore();
  }, 10_000);
});
