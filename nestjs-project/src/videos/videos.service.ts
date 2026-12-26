import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import appConfig from '../config/app.config';
import { StorageService } from '../storage/storage.service';
import type { VideoResponseDto } from './dto/video-response.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { buildAttachmentDisposition } from './content-disposition.util';
import { VideoAccessPolicy } from './video-access.policy';
import { originalVideoObject, thumbnailObject } from './video-objects.util';
import { buildVideoUrl } from './video-url.util';
import {
  DOWNLOAD_URL_LIFETIME_SECONDS,
  PLAYBACK_URL_LIFETIME_SECONDS,
  THUMBNAIL_URL_LIFETIME_SECONDS,
} from './videos.constants';
import {
  VideoNotFoundException,
  VideoNotReadyException,
} from './videos.exceptions';

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly accessPolicy: VideoAccessPolicy,
    private readonly storageService: StorageService,
    @Inject(appConfig.KEY)
    private readonly app: ConfigType<typeof appConfig>,
  ) {}

  /** userId is undefined for an anonymous request. */
  async findReadable(
    publicId: string,
    userId: string | undefined,
  ): Promise<VideoResponseDto> {
    const video = await this.getReadableVideo(publicId, userId);
    return {
      public_id: video.public_id,
      url: buildVideoUrl(this.app.url, video.public_id),
      title: video.title,
      status: video.status,
      failure_reason: video.failure_reason,
      size_bytes: video.size_bytes,
      duration_seconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      thumbnail_url: await this.signThumbnail(video),
      created_at: video.created_at,
    };
  }

  async getPlaybackUrl(
    publicId: string,
    userId: string | undefined,
  ): Promise<string> {
    const video = await this.getReadyVideo(publicId, userId);
    return this.storageService.getPublicReadUrl(
      originalVideoObject(video.id),
      PLAYBACK_URL_LIFETIME_SECONDS,
    );
  }

  async getDownloadUrl(
    publicId: string,
    userId: string | undefined,
  ): Promise<string> {
    const video = await this.getReadyVideo(publicId, userId);
    return this.storageService.getPublicReadUrl(
      originalVideoObject(video.id),
      DOWNLOAD_URL_LIFETIME_SECONDS,
      buildAttachmentDisposition(video.original_filename),
    );
  }

  private async getReadyVideo(
    publicId: string,
    userId: string | undefined,
  ): Promise<Video> {
    const video = await this.getReadableVideo(publicId, userId);
    if (video.status !== VideoStatus.READY) {
      throw new VideoNotReadyException();
    }
    return video;
  }

  // invariant: a hidden video answers exactly like a missing one.
  private async getReadableVideo(
    publicId: string,
    userId: string | undefined,
  ): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { public_id: publicId },
      relations: { channel: true },
    });
    if (!video || !this.accessPolicy.canRead(video, userId)) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  private async signThumbnail(video: Video): Promise<string | null> {
    if (video.status !== VideoStatus.READY) {
      return null;
    }
    return this.storageService.getPublicReadUrl(
      thumbnailObject(video.id),
      THUMBNAIL_URL_LIFETIME_SECONDS,
    );
  }
}
