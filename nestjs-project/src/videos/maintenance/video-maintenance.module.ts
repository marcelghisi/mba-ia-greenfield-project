import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QueueModule } from '../../queue/queue.module';
import { StorageModule } from '../../storage/storage.module';
import { Video } from '../entities/video.entity';
import { VideoProcessingModule } from '../processing/video-processing.module';
import { VideoDraftsService } from '../video-drafts.service';
import { VideoQueueService } from '../video-queue.service';
import { VIDEOS_MAINTENANCE_QUEUE, VIDEOS_QUEUE } from '../videos.constants';
import { VideoMaintenanceProcessor } from './video-maintenance.processor';
import { VideoMaintenanceService } from './video-maintenance.service';

/** Periodic jobs; imported only by the worker. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    StorageModule,
    QueueModule,
    BullModule.registerQueue(
      { name: VIDEOS_QUEUE },
      { name: VIDEOS_MAINTENANCE_QUEUE },
    ),
    VideoProcessingModule,
  ],
  providers: [
    VideoDraftsService,
    VideoQueueService,
    VideoMaintenanceService,
    VideoMaintenanceProcessor,
  ],
})
export class VideoMaintenanceModule {}
