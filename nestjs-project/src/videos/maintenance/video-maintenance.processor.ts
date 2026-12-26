import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import {
  CLEANUP_ABANDONED_UPLOADS_JOB,
  CLEANUP_INTERVAL_MS,
  RECONCILE_INTERVAL_MS,
  RECONCILE_VIDEOS_JOB,
  VIDEOS_MAINTENANCE_QUEUE,
} from '../videos.constants';
import { VideoMaintenanceService } from './video-maintenance.service';

const SCHEDULES = [
  { name: RECONCILE_VIDEOS_JOB, every: RECONCILE_INTERVAL_MS },
  { name: CLEANUP_ABANDONED_UPLOADS_JOB, every: CLEANUP_INTERVAL_MS },
];

// why: a queue of its own, so a long video does not delay the maintenance.
@Processor(VIDEOS_MAINTENANCE_QUEUE, { concurrency: 1 })
export class VideoMaintenanceProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(VideoMaintenanceProcessor.name);

  constructor(
    private readonly maintenanceService: VideoMaintenanceService,
    @InjectQueue(VIDEOS_MAINTENANCE_QUEUE)
    private readonly queue: Queue,
  ) {
    super();
  }

  /** invariant: the fixed id updates the schedule, never adds a second one. */
  async onApplicationBootstrap(): Promise<void> {
    for (const { name, every } of SCHEDULES) {
      await this.queue.upsertJobScheduler(
        name,
        { every },
        {
          name,
          opts: { removeOnComplete: true, removeOnFail: { count: 20 } },
        },
      );
    }
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case RECONCILE_VIDEOS_JOB:
        return this.maintenanceService.reconcile();
      case CLEANUP_ABANDONED_UPLOADS_JOB:
        return this.maintenanceService.cleanupAbandoned();
      default:
        throw new Error(`Unknown maintenance job: ${job.name}`);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    this.logger.error(`${job?.name ?? 'Job'} failed: ${error.message}`);
  }

  @OnWorkerEvent('error')
  onError(error: Error): void {
    this.logger.error(`Worker error: ${error.message}`);
  }
}
