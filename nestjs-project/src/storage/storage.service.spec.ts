import { NoSuchUpload, S3ServiceException } from '@aws-sdk/client-s3';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import {
  STORAGE_INTERNAL_CLIENT,
  STORAGE_PUBLIC_CLIENT,
} from './storage.constants';
import {
  MultipartUploadNotFoundError,
  StorageUnavailableException,
} from './storage.exceptions';
import { StorageService } from './storage.service';
import type { StorageObject } from './storage.types';

const OBJECT: StorageObject = { bucket: 'videos', key: 'id/original' };

function serviceError(httpStatusCode: number): S3ServiceException {
  return new S3ServiceException({
    name: 'AnyError',
    $fault: httpStatusCode >= 500 ? 'server' : 'client',
    $metadata: { httpStatusCode },
  });
}

describe('StorageService error mapping', () => {
  const internalClient = { send: jest.fn(), destroy: jest.fn() };
  const publicClient = { send: jest.fn(), destroy: jest.fn() };
  let module: TestingModule;
  let service: StorageService;

  beforeEach(async () => {
    internalClient.send.mockReset();
    module = await Test.createTestingModule({
      providers: [
        StorageService,
        { provide: STORAGE_INTERNAL_CLIENT, useValue: internalClient },
        { provide: STORAGE_PUBLIC_CLIENT, useValue: publicClient },
        {
          provide: storageConfig.KEY,
          useValue: { videosBucket: 'v', thumbnailsBucket: 't' },
        },
      ],
    }).compile();
    service = module.get(StorageService);
  });

  afterEach(async () => {
    await module.close();
  });

  it('should report a missing multipart upload as its own error', async () => {
    internalClient.send.mockRejectedValue(
      new NoSuchUpload({ message: 'gone', $metadata: { httpStatusCode: 404 } }),
    );

    await expect(
      service.abortMultipartUpload(OBJECT, 'upload'),
    ).rejects.toBeInstanceOf(MultipartUploadNotFoundError);
  });

  it('should report a 5xx answer as storage unavailable', async () => {
    internalClient.send.mockRejectedValue(serviceError(503));

    await expect(service.deleteObject(OBJECT)).rejects.toBeInstanceOf(
      StorageUnavailableException,
    );
  });

  it('should report a request without any answer as storage unavailable', async () => {
    const connectionError = Object.assign(new Error('connect ECONNREFUSED'), {
      $metadata: { attempts: 3 },
    });
    internalClient.send.mockRejectedValue(connectionError);

    await expect(service.getObjectSize(OBJECT)).rejects.toBeInstanceOf(
      StorageUnavailableException,
    );
  });

  it('should propagate a 4xx answer unchanged', async () => {
    const denied = serviceError(403);
    internalClient.send.mockRejectedValue(denied);

    await expect(service.getObjectSize(OBJECT)).rejects.toBe(denied);
  });

  it('should propagate an error that did not come from a request', async () => {
    const bug = new TypeError('bug');
    internalClient.send.mockRejectedValue(bug);

    await expect(service.ensureBuckets()).rejects.toBe(bug);
  });
});
