import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { MultipartUploadNotFoundError } from '../storage/storage.exceptions';
import { StorageService } from '../storage/storage.service';
import type { StorageObject } from '../storage/storage.types';
import { Video, VideoStatus } from './entities/video.entity';
import { originalVideoObject } from './video-objects.util';

@Injectable()
export class VideoDraftsService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
  ) {}

  /** Removes a draft and its files; returns false if it is no longer a draft. */
  async discard(videoId: string): Promise<boolean> {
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
}
