import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RefreshToken } from './auth/entities/refresh-token.entity';
import { VerificationToken } from './auth/entities/verification-token.entity';
import { Channel } from './channels/entities/channel.entity';
import databaseConfig from './config/database.config';
import { envValidationSchema } from './config/env.validation';
import queueConfig from './config/queue.config';
import storageConfig from './config/storage.config';
import { DatabaseModule } from './database/database.module';
import { StorageModule } from './storage/storage.module';
import { User } from './users/entities/user.entity';
import { VideoMaintenanceModule } from './videos/maintenance/video-maintenance.module';
import { VideoProcessingModule } from './videos/processing/video-processing.module';

/** Root of the worker process: consumes the queues and answers no request. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, queueConfig, storageConfig],
      validationSchema: envValidationSchema,
      validationOptions: { allowUnknown: true, abortEarly: false },
    }),
    DatabaseModule,
    // why: TypeORM needs every entity reachable from Video, even though the
    // worker only reads and writes videos.
    TypeOrmModule.forFeature([User, Channel, RefreshToken, VerificationToken]),
    StorageModule,
    VideoProcessingModule,
    VideoMaintenanceModule,
  ],
})
export class WorkerModule {}
