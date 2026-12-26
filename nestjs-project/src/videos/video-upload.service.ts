import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors.util';
import appConfig from '../config/app.config';
import { MultipartUploadNotFoundError } from '../storage/storage.exceptions';
import { StorageService } from '../storage/storage.service';
import type { UploadedPart } from '../storage/storage.types';
import type { ListPartsResponseDto } from './dto/list-parts-response.dto';
import type { SignPartsResponseDto } from './dto/sign-parts-response.dto';
import type { StartUploadResponseDto } from './dto/start-upload-response.dto';
import type { StartUploadDto } from './dto/start-upload.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { originalVideoObject } from './video-objects.util';
import {
  PART_URL_LIFETIME_SECONDS,
  UPLOAD_LIFETIME_MS,
  UPLOAD_PART_SIZE_BYTES,
} from './videos.constants';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  UploadNotInProgressException,
  VideoNotFoundException,
} from './videos.exceptions';

const MAX_PUBLIC_ID_ATTEMPTS = 5;

type VideoInUpload = Video & { upload_id: string };

@Injectable()
export class VideoUploadService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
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
      url: `${this.app.url}/videos/${video.public_id}`,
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

  private async findOwnUploadInProgress(
    userId: string,
    publicId: string,
  ): Promise<VideoInUpload> {
    const video = await this.findOwnVideo(userId, publicId);
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new UploadNotInProgressException();
    }
    return video as VideoInUpload;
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
