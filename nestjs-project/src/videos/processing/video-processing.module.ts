import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MediaModule } from '../../media/media.module';
import { QueueModule } from '../../queue/queue.module';
import { StorageModule } from '../../storage/storage.module';
import { Video } from '../entities/video.entity';
import { VIDEOS_QUEUE } from '../videos.constants';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

/**
 * Consumes the videos queue.
 * invariant: imported only by the worker; in the API it would run FFmpeg
 * inside the process that answers requests.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    StorageModule,
    MediaModule,
    QueueModule,
    BullModule.registerQueue({ name: VIDEOS_QUEUE }),
  ],
  providers: [VideoProcessingService, VideoProcessor],
  exports: [VideoProcessingService],
})
export class VideoProcessingModule {}
