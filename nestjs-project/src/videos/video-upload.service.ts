import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors.util';
import appConfig from '../config/app.config';
import { StorageService } from '../storage/storage.service';
import type { StartUploadResponseDto } from './dto/start-upload-response.dto';
import type { StartUploadDto } from './dto/start-upload.dto';
import { Video } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { originalVideoObject } from './video-objects.util';
import { UPLOAD_LIFETIME_MS, UPLOAD_PART_SIZE_BYTES } from './videos.constants';
import { ChannelNotFoundException } from './videos.exceptions';

const MAX_PUBLIC_ID_ATTEMPTS = 5;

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
      part_count: Math.ceil(video.size_bytes / UPLOAD_PART_SIZE_BYTES),
      upload_expires_at: new Date(
        video.created_at.getTime() + UPLOAD_LIFETIME_MS,
      ),
    };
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
