import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import {
  MultipartUploadNotFoundError,
  StorageUnavailableException,
} from './storage.exceptions';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';
import type { StorageObject } from './storage.types';

const MIN_PART_SIZE = 5 * 1024 * 1024;
const EXPIRES_IN = 60;

async function createModule(
  overrides: Partial<ConfigType<typeof storageConfig>> = {},
): Promise<TestingModule> {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
      StorageModule,
    ],
  })
    .overrideProvider(storageConfig.KEY)
    .useValue({ ...storageConfig(), ...overrides })
    .compile();
}

async function download(url: string, headers = {}): Promise<Buffer> {
  const response = await fetch(url, { headers });
  return Buffer.from(await response.arrayBuffer());
}

describe('StorageService (integration)', () => {
  let module: TestingModule;
  let service: StorageService;
  const created: StorageObject[] = [];

  beforeAll(async () => {
    module = await createModule();
    service = module.get(StorageService);
    await service.ensureBuckets();
  });

  afterAll(async () => {
    try {
      for (const object of created) {
        await service.deleteObject(object);
      }
    } finally {
      await module.close();
    }
  });

  function newObject(bucket: StorageObject['bucket'] = 'videos') {
    const object: StorageObject = { bucket, key: `${randomUUID()}/original` };
    created.push(object);
    return object;
  }

  async function sendPart(
    object: StorageObject,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<void> {
    const url = await service.getPartUploadUrl(
      object,
      uploadId,
      partNumber,
      EXPIRES_IN,
    );
    const response = await fetch(url, {
      method: 'PUT',
      body: new Uint8Array(body),
    });
    expect(response.status).toBe(200);
  }

  it('should accept ensureBuckets being called again', async () => {
    await expect(service.ensureBuckets()).resolves.toBeUndefined();
  });

  it('should resume an interrupted upload into an identical object', async () => {
    const object = newObject();
    const first = randomBytes(MIN_PART_SIZE);
    const last = randomBytes(1024);
    const uploadId = await service.createMultipartUpload(object, 'video/mp4');

    await sendPart(object, uploadId, 1, first);
    const received = await service.listParts(object, uploadId);
    expect(
      received.map(({ partNumber, sizeBytes }) => ({ partNumber, sizeBytes })),
    ).toEqual([{ partNumber: 1, sizeBytes: MIN_PART_SIZE }]);

    await sendPart(object, uploadId, 2, last);
    await service.completeMultipartUpload(
      object,
      uploadId,
      await service.listParts(object, uploadId),
    );

    const original = Buffer.concat([first, last]);
    expect(await service.getObjectSize(object)).toBe(original.length);
    const stored = await download(
      await service.getPublicReadUrl(object, EXPIRES_IN),
    );
    expect(stored.equals(original)).toBe(true);
  });

  it('should discard an aborted upload', async () => {
    const object = newObject();
    const uploadId = await service.createMultipartUpload(object, 'video/mp4');

    await service.abortMultipartUpload(object, uploadId);

    await expect(service.listParts(object, uploadId)).rejects.toBeInstanceOf(
      MultipartUploadNotFoundError,
    );
  });

  it('should serve only the requested range of a signed URL', async () => {
    const object = newObject();
    await service.putObject(object, Buffer.from('0123456789'), 'video/mp4');

    const response = await fetch(
      await service.getPublicReadUrl(object, EXPIRES_IN),
      { headers: { Range: 'bytes=2-5' } },
    );

    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(await response.text()).toBe('2345');
  });

  it('should apply the requested Content-Disposition', async () => {
    const object = newObject();
    await service.putObject(object, Buffer.from('x'), 'video/mp4');

    const response = await fetch(
      await service.getPublicReadUrl(
        object,
        EXPIRES_IN,
        'attachment; filename="a.mp4"',
      ),
    );

    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="a.mp4"',
    );
  });

  it.each(['videos', 'thumbnails'] as const)(
    'should deny unsigned reads from the %s bucket',
    async (bucket) => {
      const object = newObject(bucket);
      await service.putObject(object, Buffer.from('x'), 'image/jpeg');
      const signed = new URL(
        await service.getPublicReadUrl(object, EXPIRES_IN),
      );

      const response = await fetch(signed.origin + signed.pathname);

      expect(response.status).toBe(403);
    },
  );

  it('should return null as the size of a missing or deleted object', async () => {
    const object = newObject();
    expect(await service.getObjectSize(object)).toBeNull();

    await service.putObject(object, Buffer.from('x'), 'video/mp4');
    await service.deleteObject(object);

    expect(await service.getObjectSize(object)).toBeNull();
  });

  it('should sign client URLs for the public host and FFmpeg URLs for the internal one', async () => {
    const other = await createModule({
      publicEndpoint: 'http://storage.example.com:9000',
    });
    const signer = other.get(StorageService);
    const object: StorageObject = { bucket: 'videos', key: 'id/original' };

    const urls = {
      part: await signer.getPartUploadUrl(object, 'upload', 1, EXPIRES_IN),
      read: await signer.getPublicReadUrl(object, EXPIRES_IN),
      internal: await signer.getInternalReadUrl(object, EXPIRES_IN),
    };
    await other.close();

    expect(new URL(urls.part).host).toBe('storage.example.com:9000');
    expect(new URL(urls.read).host).toBe('storage.example.com:9000');
    expect(new URL(urls.internal).origin).toBe(
      new URL(storageConfig().endpoint).origin,
    );
  });

  it('should report a refused connection as storage unavailable', async () => {
    const offline = await createModule({ endpoint: 'http://127.0.0.1:1' });

    await expect(
      offline
        .get(StorageService)
        .createMultipartUpload(
          { bucket: 'videos', key: 'id/original' },
          'video/mp4',
        ),
    ).rejects.toBeInstanceOf(StorageUnavailableException);
    await offline.close();
  });
});
