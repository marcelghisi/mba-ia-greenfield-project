import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  PermanentMediaError,
  TemporaryMediaError,
} from '../../media/media.errors';
import { MediaService } from '../../media/media.service';
import { StorageService } from '../../storage/storage.service';
import { Video, VideoStatus } from '../entities/video.entity';
import { VideoProcessingService } from './video-processing.service';

describe('VideoProcessingService', () => {
  const repository = { findOneBy: jest.fn(), update: jest.fn() };
  const storage = { getInternalReadUrl: jest.fn(), putObject: jest.fn() };
  const media = { probe: jest.fn(), thumbnail: jest.fn() };
  let service: VideoProcessingService;

  beforeEach(async () => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    repository.findOneBy.mockResolvedValue({ id: 'video-1' });
    storage.getInternalReadUrl.mockResolvedValue('http://signed.test');
    media.probe.mockResolvedValue({ durationSeconds: 10 });
    const module = await Test.createTestingModule({
      providers: [
        VideoProcessingService,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: StorageService, useValue: storage },
        { provide: MediaService, useValue: media },
      ],
    }).compile();
    service = module.get(VideoProcessingService);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  it('should ignore a video that is missing or not in processing', async () => {
    repository.findOneBy.mockResolvedValue(null);

    await service.process('video-1');

    expect(repository.findOneBy).toHaveBeenCalledWith({
      id: 'video-1',
      status: VideoStatus.PROCESSING,
    });
    expect(media.probe).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it.each([
    new PermanentMediaError('INVALID_MEDIA', 'no video stream'),
    new TemporaryMediaError('connection refused'),
  ])('should leave the status alone on %s', async (error) => {
    media.probe.mockRejectedValue(error);

    await expect(service.process('video-1')).rejects.toBe(error);

    expect(storage.putObject).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('should not become ready when the thumbnail could not be saved', async () => {
    const error = new Error('storage down');
    storage.putObject.mockRejectedValue(error);

    await expect(service.process('video-1')).rejects.toBe(error);

    expect(repository.update).not.toHaveBeenCalled();
  });
});
