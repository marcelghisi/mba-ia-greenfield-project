import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors.util';
import appConfig from '../config/app.config';
import { MultipartUploadNotFoundError } from '../storage/storage.exceptions';
import { StorageService } from '../storage/storage.service';
import type { StorageObject, UploadedPart } from '../storage/storage.types';
import type { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import type { ListPartsResponseDto } from './dto/list-parts-response.dto';
import type { SignPartsResponseDto } from './dto/sign-parts-response.dto';
import type { StartUploadResponseDto } from './dto/start-upload-response.dto';
import type { StartUploadDto } from './dto/start-upload.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { originalVideoObject } from './video-objects.util';
import { VideoQueueService } from './video-queue.service';
import { buildVideoUrl } from './video-url.util';
import {
  PART_URL_LIFETIME_SECONDS,
  UPLOAD_LIFETIME_MS,
  UPLOAD_PART_SIZE_BYTES,
} from './videos.constants';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  UploadIncompleteException,
  UploadNotInProgressException,
  VideoNotFoundException,
} from './videos.exceptions';

const MAX_PUBLIC_ID_ATTEMPTS = 5;

type VideoInUpload = Video & { upload_id: string };

@Injectable()
export class VideoUploadService {
  private readonly logger = new Logger(VideoUploadService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly videoQueueService: VideoQueueService,
    @Inject(appConfig.KEY)
    private readonly app: ConfigType<typeof appConfig>,
  ) {}

  async start(
    userId: string,
    dto: StartUploadDto,
  ): Promise<StartUploadResponseDto> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) {
      throw new ChannelNotFoundException();
    }

    const video = await this.createDraft(channel.id, dto);
    try {
      const uploadId = await this.storageService.createMultipartUpload(
        originalVideoObject(video.id),
        video.content_type,
      );
      await this.videoRepository.update(video.id, { upload_id: uploadId });
    } catch (error) {
      await this.videoRepository.delete(video.id);
      throw error;
    }

    return {
      public_id: video.public_id,
      url: buildVideoUrl(this.app.url, video.public_id),
      title: video.title,
      status: video.status,
      part_size_bytes: UPLOAD_PART_SIZE_BYTES,
      part_count: this.countParts(video),
      upload_expires_at: new Date(
        video.created_at.getTime() + UPLOAD_LIFETIME_MS,
      ),
    };
  }

  async signParts(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<SignPartsResponseDto> {
    const video = await this.findOwnUploadInProgress(userId, publicId);
    const partCount = this.countParts(video);
    if (partNumbers.some((partNumber) => partNumber > partCount)) {
      throw new InvalidPartNumberException();
    }

    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        part_number: partNumber,
        url: await this.storageService.getPartUploadUrl(
          originalVideoObject(video.id),
          video.upload_id,
          partNumber,
          PART_URL_LIFETIME_SECONDS,
        ),
      })),
    );
    return { parts, expires_in: PART_URL_LIFETIME_SECONDS };
  }

  async listParts(
    userId: string,
    publicId: string,
  ): Promise<ListPartsResponseDto> {
    const video = await this.findOwnUploadInProgress(userId, publicId);
    const parts = await this.readUploadedParts(video);

    return {
      part_size_bytes: UPLOAD_PART_SIZE_BYTES,
      part_count: this.countParts(video),
      uploaded_parts: parts.map(({ partNumber, sizeBytes }) => ({
        part_number: partNumber,
        size_bytes: sizeBytes,
      })),
    };
  }

  async complete(
    userId: string,
    publicId: string,
  ): Promise<CompleteUploadResponseDto> {
    const video = await this.findOwnVideo(userId, publicId);
    if (video.status !== VideoStatus.DRAFT) {
      return { public_id: publicId, status: video.status };
    }
    this.assertUploadInProgress(video);
    await this.assembleOriginal(video);

    // invariant: only the call that wins this conditional update publishes, so
    // simultaneous completions start the processing once.
    const { affected } = await this.videoRepository.update(
      { id: video.id, status: VideoStatus.DRAFT },
      {
        status: VideoStatus.PROCESSING,
        processing_started_at: new Date(),
        upload_id: null,
      },
    );
    if (!affected) {
      const current = await this.findOwnVideo(userId, publicId);
      return { public_id: publicId, status: current.status };
    }

    await this.publishOrLeaveToReconciliation(video.id);
    return { public_id: publicId, status: VideoStatus.PROCESSING };
  }

  async abort(userId: string, publicId: string): Promise<void> {
    const video = await this.findOwnVideo(userId, publicId);
    const discarded = await this.discardDraft(video.id);
    if (!discarded) {
      // why: tells a video that left draft (409) from one already removed (404).
      await this.findOwnVideo(userId, publicId);
      throw new UploadNotInProgressException();
    }
  }

  /** Removes a draft and its files; returns false if it is no longer a draft. */
  async discardDraft(videoId: string): Promise<boolean> {
    return this.videoRepository.manager.transaction(async (manager) => {
      // invariant: the lock holds back the status change made by complete(),
      // so a video never reaches processing after its file was erased here.
      const video = await manager
        .createQueryBuilder(Video, 'video')
        .addSelect('video.upload_id')
        .setLock('pessimistic_write')
        .where('video.id = :videoId', { videoId })
        .andWhere('video.status = :status', { status: VideoStatus.DRAFT })
        .getOne();
      if (!video) {
        return false;
      }

      const object = originalVideoObject(video.id);
      if (video.upload_id) {
        await this.abortMultipart(object, video.upload_id);
      }
      await this.storageService.deleteObject(object);
      await manager.delete(Video, video.id);
      return true;
    });
  }

  private async abortMultipart(
    object: StorageObject,
    uploadId: string,
  ): Promise<void> {
    try {
      await this.storageService.abortMultipartUpload(object, uploadId);
    } catch (error) {
      // why: an upload that is already gone is the wanted result.
      if (!(error instanceof MultipartUploadNotFoundError)) throw error;
    }
  }

  private async assembleOriginal(video: VideoInUpload): Promise<void> {
    const object = originalVideoObject(video.id);
    try {
      const parts = await this.storageService.listParts(
        object,
        video.upload_id,
      );
      if (!this.hasEveryPart(video, parts)) {
        throw new UploadIncompleteException();
      }
      await this.storageService.completeMultipartUpload(
        object,
        video.upload_id,
        parts,
      );
    } catch (error) {
      // why: the storage forgets a finished upload, so this may be a repeated
      // completion; the object itself tells whether the file is there.
      if (!(error instanceof MultipartUploadNotFoundError)) throw error;
    }

    const storedSize = await this.storageService.getObjectSize(object);
    if (storedSize !== video.size_bytes) {
      throw new UploadNotInProgressException();
    }
  }

  // why: checking each size, not only the total, also refuses parts the storage
  // would reject for being too small.
  private hasEveryPart(video: Video, parts: UploadedPart[]): boolean {
    const partCount = this.countParts(video);
    const lastPartSize =
      video.size_bytes - (partCount - 1) * UPLOAD_PART_SIZE_BYTES;
    return (
      parts.length === partCount &&
      parts.every(
        ({ partNumber, sizeBytes }, index) =>
          partNumber === index + 1 &&
          sizeBytes ===
            (partNumber === partCount ? lastPartSize : UPLOAD_PART_SIZE_BYTES),
      )
    );
  }

  // why: the video is already saved as processing, so failing the request would
  // mislead the client; the periodic reconciliation publishes it again.
  private async publishOrLeaveToReconciliation(videoId: string): Promise<void> {
    try {
      await this.videoQueueService.publishProcessing(videoId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`Could not queue video ${videoId}: ${reason}`);
    }
  }

  private async findOwnUploadInProgress(
    userId: string,
    publicId: string,
  ): Promise<VideoInUpload> {
    const video = await this.findOwnVideo(userId, publicId);
    this.assertUploadInProgress(video);
    return video;
  }

  private assertUploadInProgress(video: Video): asserts video is VideoInUpload {
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new UploadNotInProgressException();
    }
  }

  // invariant: someone else's video answers exactly like a missing one, so the
  // response never reveals that it exists.
  private async findOwnVideo(userId: string, publicId: string): Promise<Video> {
    const video = await this.videoRepository
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .innerJoin('video.channel', 'channel')
      .where('video.public_id = :publicId', { publicId })
      .andWhere('channel.user_id = :userId', { userId })
      .getOne();
    if (!video) {
      throw new VideoNotFoundException();
    }
    return video;
  }

  private async readUploadedParts(
    video: VideoInUpload,
  ): Promise<UploadedPart[]> {
    try {
      return await this.storageService.listParts(
        originalVideoObject(video.id),
        video.upload_id,
      );
    } catch (error) {
      if (error instanceof MultipartUploadNotFoundError) {
        throw new UploadNotInProgressException();
      }
      throw error;
    }
  }

  private countParts(video: Video): number {
    return Math.ceil(video.size_bytes / UPLOAD_PART_SIZE_BYTES);
  }

  private async createDraft(
    channelId: string,
    dto: StartUploadDto,
  ): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.videoRepository.save(
          this.videoRepository.create({
            public_id: generatePublicId(),
            channel_id: channelId,
            title: dto.title ?? this.titleFrom(dto.filename),
            original_filename: dto.filename,
            content_type: dto.content_type,
            size_bytes: dto.size_bytes,
          }),
        );
      } catch (error) {
        if (
          attempt === MAX_PUBLIC_ID_ATTEMPTS ||
          !isPgUniqueViolationOnColumn(error, 'public_id')
        ) {
          throw error;
        }
      }
    }
  }

  private titleFrom(filename: string): string {
    return filename.replace(/\.[^.]*$/, '') || filename;
  }
}
