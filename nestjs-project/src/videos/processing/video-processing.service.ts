import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { PermanentMediaReason } from '../../media/media.errors';
import { MediaService } from '../../media/media.service';
import { StorageService } from '../../storage/storage.service';
import { Video, VideoStatus } from '../entities/video.entity';
import { originalVideoObject, thumbnailObject } from '../video-objects.util';
import { PROCESSING_URL_LIFETIME_SECONDS } from '../videos.constants';

export type VideoFailureReason = PermanentMediaReason | 'PROCESSING_FAILED';

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly mediaService: MediaService,
  ) {}

  /**
   * invariant: safe to repeat, because the queue may deliver a job twice; the
   * thumbnail key is fixed and only a video in processing changes status.
   */
  async process(videoId: string): Promise<void> {
    const video = await this.videoRepository.findOneBy({
      id: videoId,
      status: VideoStatus.PROCESSING,
    });
    if (!video) {
      this.logger.warn(`Video ${videoId} is not waiting for processing`);
      return;
    }

    const url = await this.storageService.getInternalReadUrl(
      originalVideoObject(video.id),
      PROCESSING_URL_LIFETIME_SECONDS,
    );
    const metadata = await this.mediaService.probe(url);
    const thumbnail = await this.mediaService.thumbnail(
      url,
      metadata.durationSeconds,
    );
    await this.storageService.putObject(
      thumbnailObject(video.id),
      thumbnail,
      'image/jpeg',
    );
    await this.leaveProcessing(video.id, {
      status: VideoStatus.READY,
      duration_seconds: metadata.durationSeconds,
      width: metadata.width,
      height: metadata.height,
      video_codec: metadata.videoCodec,
      audio_codec: metadata.audioCodec,
    });
  }

  /** The original file is kept, so the video can be processed again. */
  async fail(videoId: string, reason: VideoFailureReason): Promise<void> {
    await this.leaveProcessing(videoId, {
      status: VideoStatus.FAILED,
      failure_reason: reason,
    });
  }

  private async leaveProcessing(
    videoId: string,
    changes: Partial<Omit<Video, 'channel'>>,
  ): Promise<void> {
    await this.videoRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      changes,
    );
  }
}
