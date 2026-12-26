import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import appConfig from '../config/app.config';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideoAccessPolicy } from './video-access.policy';
import {
  VideoNotFoundException,
  VideoNotReadyException,
} from './videos.exceptions';
import { VideosService } from './videos.service';

const UNREADY = [VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.FAILED];

describe('VideosService', () => {
  const repository = { findOne: jest.fn() };
  const storage = { getPublicReadUrl: jest.fn() };
  let service: VideosService;

  beforeEach(async () => {
    jest.resetAllMocks();
    storage.getPublicReadUrl.mockResolvedValue('http://signed.test');
    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        VideoAccessPolicy,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: StorageService, useValue: storage },
        { provide: appConfig.KEY, useValue: { url: 'http://app.test' } },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  function givenVideo(status: VideoStatus, filename = 'ferias.mp4'): void {
    repository.findOne.mockResolvedValue({
      id: 'video-1',
      status,
      original_filename: filename,
      channel: { user_id: 'owner' },
    });
  }

  describe.each(['getPlaybackUrl', 'getDownloadUrl'] as const)(
    '%s',
    (method) => {
      it.each(UNREADY)(
        'should tell the owner a %s video is not ready',
        async (status) => {
          givenVideo(status);

          await expect(
            service[method]('public-1', 'owner'),
          ).rejects.toBeInstanceOf(VideoNotReadyException);
        },
      );

      it.each(UNREADY)('should hide a %s video from others', async (status) => {
        givenVideo(status);

        for (const userId of [undefined, 'someone-else']) {
          await expect(
            service[method]('public-1', userId),
          ).rejects.toBeInstanceOf(VideoNotFoundException);
        }
      });

      it('should sign a ready video for anyone', async () => {
        givenVideo(VideoStatus.READY);

        await expect(service[method]('public-1', undefined)).resolves.toBe(
          'http://signed.test',
        );
      });
    },
  );

  it.each([
    [
      'ferias.mp4',
      `attachment; filename="ferias.mp4"; filename*=UTF-8''ferias.mp4`,
    ],
    [
      'férias na praia.mp4',
      `attachment; filename="f_rias na praia.mp4"; filename*=UTF-8''f%C3%A9rias%20na%20praia.mp4`,
    ],
    [
      'a"; filename="b.exe',
      `attachment; filename="a_; filename=_b.exe"; filename*=UTF-8''a%22%3B%20filename%3D%22b.exe`,
    ],
    [
      'a\r\nSet-Cookie: x.mp4',
      `attachment; filename="a__Set-Cookie: x.mp4"; filename*=UTF-8''a__Set-Cookie%3A%20x.mp4`,
    ],
    [
      "it's (1)*.mp4",
      `attachment; filename="it's (1)*.mp4"; filename*=UTF-8''it%27s%20%281%29%2A.mp4`,
    ],
  ])(
    'should offer %j as a safe attachment name',
    async (filename, expected) => {
      givenVideo(VideoStatus.READY, filename);

      await service.getDownloadUrl('public-1', undefined);

      expect(storage.getPublicReadUrl).toHaveBeenCalledWith(
        { bucket: 'videos', key: 'video-1/original' },
        3600,
        expected,
      );
    },
  );
});
