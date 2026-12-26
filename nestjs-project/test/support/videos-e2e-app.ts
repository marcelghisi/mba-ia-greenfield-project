import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import queueConfig from '../../src/config/queue.config';
import storageConfig from '../../src/config/storage.config';
import { MailService } from '../../src/mail/mail.service';
import { MultipartUploadNotFoundError } from '../../src/storage/storage.exceptions';
import { StorageService } from '../../src/storage/storage.service';
import { Channel } from '../../src/channels/entities/channel.entity';
import { cleanAllTables } from '../../src/test/create-test-data-source';
import type { SignPartsResponseDto } from '../../src/videos/dto/sign-parts-response.dto';
import type { StartUploadResponseDto } from '../../src/videos/dto/start-upload-response.dto';
import { Video } from '../../src/videos/entities/video.entity';
import {
  originalVideoObject,
  thumbnailObject,
} from '../../src/videos/video-objects.util';
import { VIDEOS_QUEUE } from '../../src/videos/videos.constants';

const PASSWORD = 'password123';

export function errorOf(res: request.Response): string {
  return (res.body as { error: string }).error;
}

/** The whole API over real PostgreSQL, MinIO and Redis, for the video specs. */
export class VideosE2eApp {
  private constructor(
    readonly app: INestApplication<App>,
    readonly dataSource: DataSource,
    readonly storage: StorageService,
    readonly queue: Queue,
    private readonly throttlerStorage: ThrottlerStorageService,
  ) {}

  static async create(
    overrides: {
      storage?: Partial<ConfigType<typeof storageConfig>>;
      queue?: Partial<ConfigType<typeof queueConfig>>;
    } = {},
  ): Promise<VideosE2eApp> {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(storageConfig.KEY)
      .useValue({ ...storageConfig(), ...overrides.storage })
      .overrideProvider(queueConfig.KEY)
      .useValue({ ...queueConfig(), ...overrides.queue })
      .compile();
    const app = module.createNestApplication<INestApplication<App>>();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();

    const queue = module.get<Queue>(getQueueToken(VIDEOS_QUEUE), {
      strict: false,
    });
    // hazard: reset() erases this queue, so it must never be the real one.
    if (queue.opts.prefix !== 'test') {
      throw new Error('E2E tests must run with the test queue prefix');
    }
    return new VideosE2eApp(
      app,
      module.get(DataSource),
      module.get(StorageService, { strict: false }),
      queue,
      module.get<ThrottlerStorageService>(ThrottlerStorage),
    );
  }

  get videos(): Repository<Video> {
    return this.dataSource.getRepository(Video);
  }

  /** Reads a video by public_id, including its hidden upload_id. */
  async findVideo(publicId: string): Promise<Video | null> {
    return this.videos
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .where({ public_id: publicId })
      .getOne();
  }

  async reset(): Promise<void> {
    await this.discardFiles();
    await cleanAllTables(this.dataSource);
    await this.queue.obliterate({ force: true });
    this.throttlerStorage.storage.clear();
  }

  async close(): Promise<void> {
    await this.app.close();
  }

  /** Registers, confirms and logs in through the API; returns the token. */
  async login(email: string): Promise<string> {
    const server = this.app.getHttpServer();
    let token = '';
    const mail = jest
      .spyOn(
        this.app.get(MailService, { strict: false }),
        'sendConfirmationEmail',
      )
      .mockImplementationOnce((_email, _name, sentToken) => {
        token = sentToken;
        return Promise.resolve();
      });
    await request(server)
      .post('/auth/register')
      .send({ email, password: PASSWORD })
      .expect(201);
    mail.mockRestore();
    await request(server)
      .get('/auth/confirm-email')
      .query({ token })
      .expect(204);
    const res = await request(server)
      .post('/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (res.body as { access_token: string }).access_token;
  }

  /** Calls the API, as the owner of the token or, with null, anonymously. */
  call(
    method: 'get' | 'post' | 'delete',
    path: string,
    token: string | null,
  ): request.Test {
    const call = request(this.app.getHttpServer())[method](path);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  }

  async startUpload(
    token: string,
    sizeBytes: number,
  ): Promise<StartUploadResponseDto> {
    const res = await this.call('post', '/videos', token)
      .send({
        filename: 'ferias.mp4',
        content_type: 'video/mp4',
        size_bytes: sizeBytes,
      })
      .expect(201);
    return res.body as StartUploadResponseDto;
  }

  async signParts(
    token: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<SignPartsResponseDto> {
    const res = await this.call(
      'post',
      `/videos/${publicId}/upload/part-urls`,
      token,
    )
      .send({ part_numbers: partNumbers })
      .expect(200);
    return res.body as SignPartsResponseDto;
  }

  /** Sends one part straight to the storage, like the browser would. */
  async sendPart(
    token: string,
    publicId: string,
    partNumber: number,
    content: number | Uint8Array<ArrayBuffer>,
  ): Promise<void> {
    const { parts } = await this.signParts(token, publicId, [partNumber]);
    const stored = await fetch(parts[0].url, {
      method: 'PUT',
      body: typeof content === 'number' ? new Uint8Array(content) : content,
    });
    expect(stored.status).toBe(200);
  }

  /** Saves a video straight to the database, in any status. */
  async insertVideo(
    ownerEmail: string,
    data: Partial<Video> & Pick<Video, 'public_id' | 'status'>,
  ): Promise<Video> {
    const channel = await this.dataSource
      .getRepository(Channel)
      .findOneByOrFail({ user: { email: ownerEmail } });
    return this.videos.save({
      channel_id: channel.id,
      title: 'Férias',
      original_filename: 'ferias.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      ...data,
    });
  }

  private async discardFiles(): Promise<void> {
    const videos = await this.videos
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .getMany();
    for (const { id, upload_id } of videos) {
      const original = originalVideoObject(id);
      await this.storage.deleteObject(original);
      await this.storage.deleteObject(thumbnailObject(id));
      if (!upload_id) continue;
      try {
        await this.storage.abortMultipartUpload(original, upload_id);
      } catch (error) {
        // why: the scenario itself may already have ended the upload.
        if (!(error instanceof MultipartUploadNotFoundError)) throw error;
      }
    }
  }
}
