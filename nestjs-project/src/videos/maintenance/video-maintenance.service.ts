import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { type FindOptionsWhere, LessThan, type Repository } from 'typeorm';
import { Video, VideoStatus } from '../entities/video.entity';
import { VideoProcessingService } from '../processing/video-processing.service';
import { VideoDraftsService } from '../video-drafts.service';
import { VideoQueueService } from '../video-queue.service';
import {
  STUCK_PROCESSING_AFTER_MS,
  UPLOAD_LIFETIME_MS,
} from '../videos.constants';

@Injectable()
export class VideoMaintenanceService {
  private readonly logger = new Logger(VideoMaintenanceService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly queueService: VideoQueueService,
    private readonly processingService: VideoProcessingService,
    private readonly draftsService: VideoDraftsService,
  ) {}

  /** Recovers videos left in processing without anyone working on them. */
  async reconcile(): Promise<void> {
    await this.forEachVideo(
      {
        status: VideoStatus.PROCESSING,
        processing_started_at: LessThan(ago(STUCK_PROCESSING_AFTER_MS)),
      },
      (videoId) => this.reconcileVideo(videoId),
    );
  }

  /** Removes drafts whose upload was never completed. */
  async cleanupAbandoned(): Promise<void> {
    await this.forEachVideo(
      {
        status: VideoStatus.DRAFT,
        created_at: LessThan(ago(UPLOAD_LIFETIME_MS)),
      },
      async (videoId) => {
        if (await this.draftsService.discard(videoId)) {
          this.logger.log(`Removed abandoned upload ${videoId}`);
        }
      },
    );
  }

  private async reconcileVideo(videoId: string): Promise<void> {
    // why: a long queue also keeps a video waiting for more than the limit, so
    // only the job tells a stuck video from one that is still in line.
    const situation = await this.queueService.getJobSituation(videoId);
    if (situation === 'missing') {
      await this.queueService.publishProcessing(videoId);
      this.logger.warn(`Published stuck video ${videoId} again`);
    } else if (situation === 'exhausted') {
      await this.processingService.fail(videoId, 'PROCESSING_FAILED');
      this.logger.warn(`Marked exhausted video ${videoId} as failed`);
    }
  }

  // why: one at a time and isolated, so a video with a problem does not keep
  // the others from being handled.
  private async forEachVideo(
    where: FindOptionsWhere<Video>,
    action: (videoId: string) => Promise<void>,
  ): Promise<void> {
    const videos = await this.videoRepository.find({
      select: { id: true },
      where,
    });
    for (const { id } of videos) {
      try {
        await action(id);
      } catch (error) {
        this.logger.error(
          `Maintenance of video ${id} failed: ${(error as Error).message}`,
        );
      }
    }
  }
}

function ago(milliseconds: number): Date {
  return new Date(Date.now() - milliseconds);
}
