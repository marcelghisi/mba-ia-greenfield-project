import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Video } from '../entities/video.entity';
import { VideoProcessingService } from '../processing/video-processing.service';
import { VideoDraftsService } from '../video-drafts.service';
import { VideoQueueService } from '../video-queue.service';
import { VideoMaintenanceService } from './video-maintenance.service';

describe('VideoMaintenanceService', () => {
  const repository = { find: jest.fn() };
  const queue = { getJobSituation: jest.fn(), publishProcessing: jest.fn() };
  const processing = { fail: jest.fn() };
  const drafts = { discard: jest.fn() };
  let service: VideoMaintenanceService;
  let logError: jest.SpyInstance;

  beforeEach(async () => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    repository.find.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    const module = await Test.createTestingModule({
      providers: [
        VideoMaintenanceService,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: VideoQueueService, useValue: queue },
        { provide: VideoProcessingService, useValue: processing },
        { provide: VideoDraftsService, useValue: drafts },
      ],
    }).compile();
    service = module.get(VideoMaintenanceService);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  it('should keep cleaning when one draft fails', async () => {
    drafts.discard
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('storage down'))
      .mockResolvedValueOnce(true);

    await service.cleanupAbandoned();

    expect(drafts.discard.mock.calls).toEqual([['a'], ['b'], ['c']]);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('should keep reconciling when one video fails', async () => {
    queue.getJobSituation.mockResolvedValue('missing');
    queue.publishProcessing.mockRejectedValueOnce(new Error('redis down'));

    await service.reconcile();

    expect(queue.publishProcessing.mock.calls).toEqual([['a'], ['b'], ['c']]);
    expect(logError).toHaveBeenCalledTimes(1);
  });
});
