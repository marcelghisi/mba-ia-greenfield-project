import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelsModule } from '../channels/channels.module';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { Video } from './entities/video.entity';
import { VideoQueueService } from './video-queue.service';
import { VideoUploadService } from './video-upload.service';
import { VideoUploadsController } from './video-uploads.controller';
import { VIDEOS_QUEUE } from './videos.constants';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    ChannelsModule,
    StorageModule,
    QueueModule,
    BullModule.registerQueue({ name: VIDEOS_QUEUE }),
  ],
  controllers: [VideoUploadsController],
  providers: [VideoQueueService, VideoUploadService],
})
export class VideosModule {}
