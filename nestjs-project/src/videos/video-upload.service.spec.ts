import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import appConfig from '../config/app.config';
import { StorageUnavailableException } from '../storage/storage.exceptions';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoUploadService } from './video-upload.service';
import { ChannelNotFoundException } from './videos.exceptions';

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
  };
  const channels = { findByUserId: jest.fn() };
  const storage = { createMultipartUpload: jest.fn() };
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
});
