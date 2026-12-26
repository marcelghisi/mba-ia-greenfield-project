import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QueueModule } from '../queue/queue.module';
import { Video } from './entities/video.entity';
import { VideoQueueService } from './video-queue.service';
import { VIDEOS_QUEUE } from './videos.constants';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    QueueModule,
    BullModule.registerQueue({ name: VIDEOS_QUEUE }),
  ],
  providers: [VideoQueueService],
})
export class VideosModule {}
