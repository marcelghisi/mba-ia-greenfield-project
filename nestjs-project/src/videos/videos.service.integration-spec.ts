import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import appConfig from '../config/app.config';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { thumbnailObject } from './video-objects.util';
import { VideoNotFoundException } from './videos.exceptions';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const PUBLIC_ID = 'abcDEF123-_';

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  let channel: Channel;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [appConfig, queueConfig, storageConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    service = module.get(VideosService);
    storage = module.get(StorageService, { strict: false });
    dataSource = module.get(DataSource);
    await storage.ensureBuckets();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'owner@example.com', password: 'hash' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'owner', nickname: 'owner', user_id: user.id });
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await module.close();
  });

  function saveVideo(status: VideoStatus): Promise<Video> {
    return dataSource.getRepository(Video).save({
      public_id: PUBLIC_ID,
      channel_id: channel.id,
      title: 'Férias',
      status,
      original_filename: 'ferias.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
    });
  }

  it('should sign a thumbnail anyone can open when the video is ready', async () => {
    const thumbnail = thumbnailObject((await saveVideo(VideoStatus.READY)).id);
    await storage.putObject(thumbnail, Buffer.from('jpeg'), 'image/jpeg');

    const result = await service.findReadable(PUBLIC_ID, undefined);

    const response = await fetch(result.thumbnail_url!);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('jpeg');
    expect(
      new URL(result.thumbnail_url!).searchParams.get('X-Amz-Expires'),
    ).toBe('3600');
    await storage.deleteObject(thumbnail);
  });

  it('should recognize the owner through the channel', async () => {
    await saveVideo(VideoStatus.PROCESSING);

    await expect(
      service.findReadable(PUBLIC_ID, channel.user_id),
    ).resolves.toMatchObject({
      status: VideoStatus.PROCESSING,
      thumbnail_url: null,
    });
    // why: the channel id is not a user id and must not grant access.
    await expect(
      service.findReadable(PUBLIC_ID, channel.id),
    ).rejects.toBeInstanceOf(VideoNotFoundException);
  });
});
