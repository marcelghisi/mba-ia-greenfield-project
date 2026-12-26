import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import appConfig from '../config/app.config';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import { MultipartUploadNotFoundError } from '../storage/storage.exceptions';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import { originalVideoObject } from './video-objects.util';
import { VideoUploadService } from './video-upload.service';
import { VIDEOS_QUEUE } from './videos.constants';
import {
  UploadNotInProgressException,
  VideoNotFoundException,
} from './videos.exceptions';
import { VideosModule } from './videos.module';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('VideoUploadService (integration)', () => {
  let module: TestingModule;
  let service: VideoUploadService;
  let storage: StorageService;
  let dataSource: DataSource;
  let queue: Queue;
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
    service = module.get(VideoUploadService);
    storage = module.get(StorageService, { strict: false });
    dataSource = module.get(DataSource);
    queue = module.get<Queue>(getQueueToken(VIDEOS_QUEUE), { strict: false });
    // hazard: obliterate below erases the whole queue under this prefix.
    expect(queue.opts.prefix).toBe('test');
    await storage.ensureBuckets();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'owner@example.com', password: 'hash' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'owner', nickname: 'owner', user_id: user.id });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    await module.close();
  });

  it('should save a draft whose upload_id is open in the storage', async () => {
    const result = await service.start(channel.user_id, {
      filename: 'ferias.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
    });

    const video = await dataSource
      .getRepository(Video)
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .where({ public_id: result.public_id })
      .getOneOrFail();
    expect(video).toMatchObject({
      channel_id: channel.id,
      status: VideoStatus.DRAFT,
      original_filename: 'ferias.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
    });
    const object = originalVideoObject(video.id);
    await expect(storage.listParts(object, video.upload_id!)).resolves.toEqual(
      [],
    );
    await storage.abortMultipartUpload(object, video.upload_id!);
  });

  it('should tell which parts are missing after an interruption', async () => {
    const PART_SIZE = 16 * 1024 ** 2;
    const { public_id } = await service.start(channel.user_id, {
      filename: 'ferias.mp4',
      content_type: 'video/mp4',
      size_bytes: PART_SIZE + 10,
    });
    const send = async (partNumber: number, size: number): Promise<void> => {
      const { parts } = await service.signParts(channel.user_id, public_id, [
        partNumber,
      ]);
      const response = await fetch(parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(size),
      });
      expect(response.status).toBe(200);
    };

    await send(2, 10);
    const interrupted = await service.listParts(channel.user_id, public_id);
    expect(interrupted).toEqual({
      part_size_bytes: PART_SIZE,
      part_count: 2,
      uploaded_parts: [{ part_number: 2, size_bytes: 10 }],
    });

    await send(1, PART_SIZE);
    const resumed = await service.listParts(channel.user_id, public_id);
    expect(resumed.uploaded_parts).toEqual([
      { part_number: 1, size_bytes: PART_SIZE },
      { part_number: 2, size_bytes: 10 },
    ]);

    const video = await dataSource
      .getRepository(Video)
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .getOneOrFail();
    await storage.abortMultipartUpload(
      originalVideoObject(video.id),
      video.upload_id!,
    );
  });

  it('should join the file and queue one job for simultaneous completions', async () => {
    const { public_id } = await service.start(channel.user_id, {
      filename: 'ferias.mp4',
      content_type: 'video/mp4',
      size_bytes: 5,
    });
    const { parts } = await service.signParts(channel.user_id, public_id, [1]);
    await fetch(parts[0].url, { method: 'PUT', body: 'abcde' });

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        service.complete(channel.user_id, public_id),
      ),
    );

    expect(new Set(results.map(({ status }) => status))).toEqual(
      new Set([VideoStatus.PROCESSING]),
    );
    const video = await dataSource
      .getRepository(Video)
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .getOneOrFail();
    expect(video.status).toBe(VideoStatus.PROCESSING);
    expect(video.processing_started_at).toBeInstanceOf(Date);
    expect(video.upload_id).toBeNull();
    expect((await queue.getJobs()).map((job) => job.id)).toEqual([video.id]);

    const object = originalVideoObject(video.id);
    expect(await storage.getObjectSize(object)).toBe(5);
    await storage.deleteObject(object);
  });

  describe('abort', () => {
    async function startSmallUpload(): Promise<{
      publicId: string;
      video: Video;
    }> {
      const { public_id } = await service.start(channel.user_id, {
        filename: 'ferias.mp4',
        content_type: 'video/mp4',
        size_bytes: 5,
      });
      const { parts } = await service.signParts(
        channel.user_id,
        public_id,
        [1],
      );
      await fetch(parts[0].url, { method: 'PUT', body: 'abcde' });
      const video = await dataSource
        .getRepository(Video)
        .createQueryBuilder('video')
        .addSelect('video.upload_id')
        .where({ public_id })
        .getOneOrFail();
      return { publicId: public_id, video };
    }

    it('should remove the draft and the parts already sent', async () => {
      const { publicId, video } = await startSmallUpload();

      await service.abort(channel.user_id, publicId);

      expect(await dataSource.getRepository(Video).count()).toBe(0);
      await expect(
        storage.listParts(originalVideoObject(video.id), video.upload_id!),
      ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
    });

    it('should remove a file joined before the status changed', async () => {
      const { publicId, video } = await startSmallUpload();
      const object = originalVideoObject(video.id);
      await storage.completeMultipartUpload(
        object,
        video.upload_id!,
        await storage.listParts(object, video.upload_id!),
      );

      await service.abort(channel.user_id, publicId);

      expect(await storage.getObjectSize(object)).toBeNull();
      expect(await dataSource.getRepository(Video).count()).toBe(0);
    });

    it('should not accept a completion that arrives during the cancel', async () => {
      const { publicId } = await startSmallUpload();
      let completion: Promise<unknown> | undefined;
      const abortSpy = jest
        .spyOn(storage, 'abortMultipartUpload')
        .mockImplementationOnce(async (object, uploadId) => {
          completion = service
            .complete(channel.user_id, publicId)
            .catch((error: unknown) => error);
          // why: long enough for the completion to join the file and stop at
          // the locked row.
          await new Promise((resolve) => setTimeout(resolve, 300));
          abortSpy.mockRestore();
          return storage.abortMultipartUpload(object, uploadId);
        });

      await service.abort(channel.user_id, publicId);

      expect(await completion).toBeInstanceOf(VideoNotFoundException);
      expect(await queue.getJobs()).toEqual([]);
    });

    it('should never leave a processing video without its file', async () => {
      const outcomes = new Set<string>();
      for (let round = 0; round < 40; round++) {
        const { publicId, video } = await startSmallUpload();
        const object = originalVideoObject(video.id);
        const afterMs = (ms: number) =>
          new Promise((resolve) => setTimeout(resolve, ms));

        // why: shifting the start walks the cancel across every step of the
        // completion, instead of always racing the same two instants.
        const [completed, aborted] = await Promise.allSettled([
          service.complete(channel.user_id, publicId),
          afterMs((round % 10) * 1.5).then(() =>
            service.abort(channel.user_id, publicId),
          ),
        ]);

        for (const result of [completed, aborted]) {
          if (result.status === 'rejected') {
            expect([
              UploadNotInProgressException,
              VideoNotFoundException,
            ]).toContain((result.reason as Error).constructor);
          }
        }
        const current = await dataSource
          .getRepository(Video)
          .findOneBy({ id: video.id });
        const size = await storage.getObjectSize(object);
        expect(completed.status === 'fulfilled').toBe(current !== null);
        expect(aborted.status === 'fulfilled').toBe(current === null);
        if (current) {
          expect(current.status).toBe(VideoStatus.PROCESSING);
          expect(size).toBe(5);
          await storage.deleteObject(object);
        } else {
          expect(size).toBeNull();
        }
        outcomes.add(current ? 'completed' : 'cancelled');
      }
      expect(outcomes).toEqual(new Set(['completed', 'cancelled']));
    }, 20_000);
  });
});
