import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import storageConfig from '../../config/storage.config';
import { MediaModule } from '../../media/media.module';
import { StorageModule } from '../../storage/storage.module';
import { StorageService } from '../../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { generateVideo } from '../../test/media-fixtures';
import { saveVideo } from '../../test/video-fixtures';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from '../entities/video.entity';
import { originalVideoObject, thumbnailObject } from '../video-objects.util';
import { VideoProcessingService } from './video-processing.service';

const ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoProcessingService (integration)', () => {
  let module: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
  let dataSource: DataSource;
  let content: Buffer;
  let video: Video;

  beforeAll(async () => {
    const directory = mkdtempSync(join(tmpdir(), 'processing-'));
    generateVideo(join(directory, 'video.mp4'), { audioCodec: 'aac' });
    content = readFileSync(join(directory, 'video.mp4'));
    rmSync(directory, { recursive: true });

    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        TypeOrmModule.forRoot(createTestDataSource(ENTITIES).options),
        TypeOrmModule.forFeature([Video]),
        StorageModule,
        MediaModule,
      ],
      providers: [VideoProcessingService],
    }).compile();
    service = module.get(VideoProcessingService);
    storage = module.get(StorageService, { strict: false });
    dataSource = module.get(DataSource);
    await storage.ensureBuckets();
  });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    await cleanAllTables(dataSource);
    video = await saveVideo(dataSource);
    await storage.putObject(
      originalVideoObject(video.id),
      content,
      'video/mp4',
    );
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await storage.deleteObject(originalVideoObject(video.id));
    await storage.deleteObject(thumbnailObject(video.id));
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await module.close();
  });

  const reload = () =>
    dataSource.getRepository(Video).findOneByOrFail({ id: video.id });

  it('should save the metadata and the thumbnail of a real video', async () => {
    await service.process(video.id);

    const saved = await reload();
    expect(saved).toMatchObject({
      status: VideoStatus.READY,
      failure_reason: null,
      width: 320,
      height: 240,
      video_codec: 'h264',
      audio_codec: 'aac',
    });
    expect(saved.duration_seconds).toBeCloseTo(2, 1);
    const thumbnail = await fetch(
      await storage.getInternalReadUrl(thumbnailObject(video.id), 60),
    );
    expect(thumbnail.headers.get('content-type')).toBe('image/jpeg');
    const bytes = Buffer.from(await thumbnail.arrayBuffer());
    expect(bytes.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  });

  it('should change nothing when a ready video is processed again', async () => {
    await service.process(video.id);
    const before = await reload();

    await service.process(video.id);
    await service.fail(video.id, 'PROCESSING_FAILED');

    expect(await reload()).toEqual(before);
  });

  it('should end in the same state when delivered twice at once', async () => {
    await Promise.all([service.process(video.id), service.process(video.id)]);

    expect((await reload()).status).toBe(VideoStatus.READY);
  });

  it('should keep the original file after a failure', async () => {
    await service.fail(video.id, 'PROCESSING_FAILED');

    expect(await reload()).toMatchObject({
      status: VideoStatus.FAILED,
      failure_reason: 'PROCESSING_FAILED',
    });
    expect(await storage.getObjectSize(originalVideoObject(video.id))).toBe(
      content.length,
    );
  });
});
