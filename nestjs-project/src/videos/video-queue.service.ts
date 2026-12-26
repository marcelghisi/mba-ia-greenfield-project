import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';
import { PROCESS_VIDEO_JOB, VIDEOS_QUEUE } from './videos.constants';

export interface ProcessVideoPayload {
  videoId: string;
}

export type JobSituation = 'missing' | 'in_progress' | 'exhausted';

const PUBLISH_TIMEOUT_MS = 3_000;
const SEVEN_DAYS_IN_SECONDS = 7 * 24 * 60 * 60;

const PROCESS_VIDEO_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
  // invariant: failed jobs stay readable, because getJobSituation tells an
  // exhausted job from a lost one by finding it here.
  removeOnFail: { age: SEVEN_DAYS_IN_SECONDS },
};

@Injectable()
export class VideoQueueService {
  private readonly logger = new Logger(VideoQueueService.name);

  constructor(
    @InjectQueue(VIDEOS_QUEUE)
    private readonly queue: Queue<ProcessVideoPayload>,
  ) {
    this.queue.on('error', (error) => {
      this.logger.error(`Queue connection error: ${error.message}`);
    });
  }

  async publishProcessing(videoId: string): Promise<void> {
    await this.failAfterTimeout(
      this.queue.add(
        PROCESS_VIDEO_JOB,
        { videoId },
        { ...PROCESS_VIDEO_OPTIONS, jobId: videoId },
      ),
    );
  }

  async getJobSituation(videoId: string): Promise<JobSituation> {
    const job = await this.queue.getJob(videoId);
    const state = job ? await job.getState() : 'unknown';
    if (state === 'unknown') {
      return 'missing';
    }
    return state === 'failed' ? 'exhausted' : 'in_progress';
  }

  // why: BullMQ waits for Redis to come back, and its enableOfflineQueue option
  // does not cover a Redis that was already down when the queue was created.
  // A late delivery is harmless: jobId keeps a single job per video.
  private async failAfterTimeout<T>(operation: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Video queue did not respond in time')),
        PUBLISH_TIMEOUT_MS,
      );
    });
    try {
      return await Promise.race([operation, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
