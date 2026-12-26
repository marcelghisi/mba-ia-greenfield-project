import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { PermanentMediaError } from '../../media/media.errors';
import type { ProcessVideoPayload } from '../video-queue.service';
import { VIDEOS_QUEUE } from '../videos.constants';
import { VideoProcessingService } from './video-processing.service';

@Processor(VIDEOS_QUEUE, { concurrency: 1 })
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(private readonly processingService: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoPayload>): Promise<void> {
    const { videoId } = job.data;
    try {
      await this.processingService.process(videoId);
    } catch (error) {
      if (!(error instanceof PermanentMediaError)) throw error;
      // why: saved before the job ends, so the specific reason survives a
      // worker that dies right after.
      await this.processingService.fail(videoId, error.reason);
      throw new UnrecoverableError(error.message);
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoPayload> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { videoId } = job.data;
    // invariant: BullMQ sets finishedOn only when there is no retry left,
    // whether by attempts, by a permanent error or by a stalled job.
    const isFinal = job.finishedOn !== undefined;
    this.logger.warn(
      `Video ${videoId} failed on attempt ${job.attemptsMade}${isFinal ? ' (final)' : ''}: ${error.message}`,
    );
    if (!isFinal) return;

    try {
      // why: does nothing after a permanent error, which already saved its
      // reason and took the video out of processing.
      await this.processingService.fail(videoId, 'PROCESSING_FAILED');
    } catch (failure) {
      // why: nobody awaits this listener, so a rejection would end the worker;
      // the reconciliation finds the exhausted job and finishes the work.
      this.logger.error(
        `Could not mark video ${videoId} as failed: ${(failure as Error).message}`,
      );
    }
  }

  @OnWorkerEvent('error')
  onError(error: Error): void {
    this.logger.error(`Worker error: ${error.message}`);
  }
}
