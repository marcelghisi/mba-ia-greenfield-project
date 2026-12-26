import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import appConfig from '../config/app.config';
import {
  MultipartUploadNotFoundError,
  StorageUnavailableException,
} from '../storage/storage.exceptions';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoDraftsService } from './video-drafts.service';
import { VideoQueueService } from './video-queue.service';
import { VideoUploadService } from './video-upload.service';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  UploadIncompleteException,
  UploadNotInProgressException,
  VideoNotFoundException,
} from './videos.exceptions';

const DTO = {
  filename: 'minhas.ferias.mp4',
  content_type: 'video/mp4',
  size_bytes: 1,
};

function publicIdCollision(): QueryFailedError {
  return Object.assign(new QueryFailedError('INSERT', [], new Error()), {
    code: '23505',
    detail: 'Key (public_id)=(abc) already exists.',
  });
}

describe('VideoUploadService', () => {
  const repository = {
    create: jest.fn((data: Partial<Video>) => data),
    save: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    createQueryBuilder: jest.fn(),
  };
  const channels = { findByUserId: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    getPartUploadUrl: jest.fn(),
    listParts: jest.fn(),
    completeMultipartUpload: jest.fn(),
    getObjectSize: jest.fn(),
  };
  const queue = { publishProcessing: jest.fn() };
  let service: VideoUploadService;

  beforeEach(async () => {
    jest.resetAllMocks();
    repository.create.mockImplementation((data) => data);
    repository.save.mockImplementation((data: Partial<Video>) =>
      Promise.resolve({
        id: 'video-1',
        status: VideoStatus.DRAFT,
        created_at: new Date('2026-01-01T00:00:00Z'),
        ...data,
      }),
    );
    channels.findByUserId.mockResolvedValue({ id: 'channel-1' });
    storage.createMultipartUpload.mockResolvedValue('upload-1');

    const module = await Test.createTestingModule({
      providers: [
        VideoUploadService,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: ChannelsService, useValue: channels },
        { provide: StorageService, useValue: storage },
        { provide: VideoQueueService, useValue: queue },
        { provide: VideoDraftsService, useValue: { discard: jest.fn() } },
        { provide: appConfig.KEY, useValue: { url: 'http://app.test' } },
      ],
    }).compile();
    service = module.get(VideoUploadService);
  });

  it.each([
    [1, 1],
    [16_777_216, 1],
    [16_777_217, 2],
    [10_737_418_240, 640],
  ])('should split %d bytes into %d part(s)', async (size_bytes, expected) => {
    const result = await service.start('user-1', { ...DTO, size_bytes });

    expect(result.part_count).toBe(expected);
  });

  it.each([
    ['minhas.ferias.mp4', 'minhas.ferias'],
    ['ferias', 'ferias'],
    ['.mp4', '.mp4'],
  ])('should title an untitled %s as %s', async (filename, expected) => {
    const result = await service.start('user-1', { ...DTO, filename });

    expect(result.title).toBe(expected);
  });

  it('should prefer the given title', async () => {
    const result = await service.start('user-1', { ...DTO, title: 'Praia' });

    expect(result.title).toBe('Praia');
  });

  it('should try another public_id after a collision', async () => {
    repository.save.mockRejectedValueOnce(publicIdCollision());

    const result = await service.start('user-1', DTO);

    const tried = repository.create.mock.calls.map(([data]) => data.public_id);
    expect(tried).toHaveLength(2);
    expect(tried[0]).not.toBe(tried[1]);
    expect(result.public_id).toBe(tried[1]);
  });

  it('should give up when every public_id collides', async () => {
    const collision = publicIdCollision();
    repository.save.mockRejectedValue(collision);

    await expect(service.start('user-1', DTO)).rejects.toBe(collision);
    expect(storage.createMultipartUpload).not.toHaveBeenCalled();
  });

  it('should remove the draft and rethrow when the storage fails', async () => {
    const failure = new StorageUnavailableException();
    storage.createMultipartUpload.mockRejectedValue(failure);

    await expect(service.start('user-1', DTO)).rejects.toBe(failure);
    expect(repository.delete).toHaveBeenCalledWith('video-1');
  });

  it('should reject a user without a channel before creating anything', async () => {
    channels.findByUserId.mockResolvedValue(null);

    await expect(service.start('user-1', DTO)).rejects.toBeInstanceOf(
      ChannelNotFoundException,
    );
    expect(repository.save).not.toHaveBeenCalled();
  });

  function givenOwnVideo(video: Partial<Video> | null): void {
    const query = {
      addSelect: jest.fn().mockReturnThis(),
      innerJoin: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(video),
    };
    repository.createQueryBuilder.mockReturnValue(query);
  }

  const TWO_PART_DRAFT: Partial<Video> = {
    id: 'video-1',
    status: VideoStatus.DRAFT,
    upload_id: 'upload-1',
    size_bytes: 16_777_217,
  };

  describe.each([
    ['signParts', () => service.signParts('user-1', 'public-1', [1])],
    ['listParts', () => service.listParts('user-1', 'public-1')],
  ])('%s', (_name, act) => {
    it('should answer not found when the user owns no such video', async () => {
      givenOwnVideo(null);

      await expect(act()).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it.each([VideoStatus.PROCESSING, VideoStatus.READY, VideoStatus.FAILED])(
      'should reject a %s video',
      async (status) => {
        givenOwnVideo({ ...TWO_PART_DRAFT, status });

        await expect(act()).rejects.toBeInstanceOf(
          UploadNotInProgressException,
        );
      },
    );

    it('should reject a draft whose upload was never opened', async () => {
      givenOwnVideo({ ...TWO_PART_DRAFT, upload_id: null });

      await expect(act()).rejects.toBeInstanceOf(UploadNotInProgressException);
    });
  });

  it('should sign up to the last part and refuse the next one', async () => {
    givenOwnVideo(TWO_PART_DRAFT);
    storage.getPartUploadUrl.mockResolvedValue('http://signed.test');

    await expect(service.signParts('user-1', 'public-1', [2])).resolves.toEqual(
      {
        parts: [{ part_number: 2, url: 'http://signed.test' }],
        expires_in: 3600,
      },
    );
    await expect(
      service.signParts('user-1', 'public-1', [2, 3]),
    ).rejects.toBeInstanceOf(InvalidPartNumberException);
  });

  it('should treat an upload the storage no longer has as not in progress', async () => {
    givenOwnVideo(TWO_PART_DRAFT);
    storage.listParts.mockRejectedValue(new MultipartUploadNotFoundError());

    await expect(
      service.listParts('user-1', 'public-1'),
    ).rejects.toBeInstanceOf(UploadNotInProgressException);
  });

  describe('complete', () => {
    const FULL = 16_777_216;
    const BOTH_PARTS = [
      { partNumber: 1, sizeBytes: FULL, etag: 'a' },
      { partNumber: 2, sizeBytes: 1, etag: 'b' },
    ];
    const act = () => service.complete('user-1', 'public-1');

    beforeEach(() => {
      givenOwnVideo(TWO_PART_DRAFT);
      storage.listParts.mockResolvedValue(BOTH_PARTS);
      storage.getObjectSize.mockResolvedValue(FULL + 1);
      repository.update.mockResolvedValue({ affected: 1 });
    });

    it.each([
      ['a part is missing', [BOTH_PARTS[0]]],
      [
        'the last part is short',
        [BOTH_PARTS[0]].concat({
          partNumber: 2,
          sizeBytes: 0,
          etag: 'b',
        }),
      ],
      [
        'only the total matches',
        [
          { partNumber: 1, sizeBytes: 1, etag: 'a' },
          { partNumber: 2, sizeBytes: FULL, etag: 'b' },
        ],
      ],
    ])('should refuse the upload when %s', async (_case, parts) => {
      storage.listParts.mockResolvedValue(parts);

      await expect(act()).rejects.toBeInstanceOf(UploadIncompleteException);
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('should return the current status of a completed upload', async () => {
      givenOwnVideo({ ...TWO_PART_DRAFT, status: VideoStatus.READY });

      await expect(act()).resolves.toEqual({
        public_id: 'public-1',
        status: VideoStatus.READY,
      });
      expect(queue.publishProcessing).not.toHaveBeenCalled();
    });

    it('should accept a draft whose file the storage had already joined', async () => {
      storage.listParts.mockRejectedValue(new MultipartUploadNotFoundError());

      await expect(act()).resolves.toMatchObject({
        status: VideoStatus.PROCESSING,
      });
      expect(queue.publishProcessing).toHaveBeenCalledWith('video-1');
    });

    it('should refuse a draft with neither upload nor file', async () => {
      storage.listParts.mockRejectedValue(new MultipartUploadNotFoundError());
      storage.getObjectSize.mockResolvedValue(null);

      await expect(act()).rejects.toBeInstanceOf(UploadNotInProgressException);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('should not publish when another call changed the status first', async () => {
      repository.update.mockResolvedValue({ affected: 0 });

      await act();

      expect(queue.publishProcessing).not.toHaveBeenCalled();
    });

    it('should stay accepted when the queue is down', async () => {
      const logError = jest.spyOn(Logger.prototype, 'error').mockReturnValue();
      queue.publishProcessing.mockRejectedValue(new Error('queue down'));

      await expect(act()).resolves.toMatchObject({
        status: VideoStatus.PROCESSING,
      });
      expect(logError).toHaveBeenCalledWith(
        expect.stringContaining('queue down'),
      );
      logError.mockRestore();
    });
  });
});
