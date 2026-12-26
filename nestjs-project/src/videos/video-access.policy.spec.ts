import { VideoStatus } from './entities/video.entity';
import { VideoAccessPolicy } from './video-access.policy';

const { DRAFT, PROCESSING, READY, FAILED } = VideoStatus;

describe('VideoAccessPolicy', () => {
  const policy = new VideoAccessPolicy();
  const canRead = (status: VideoStatus, userId?: string) =>
    policy.canRead({ status, channel: { user_id: 'owner' } }, userId);

  it.each([DRAFT, PROCESSING, READY, FAILED])(
    'should let the owner read a %s video',
    (status) => {
      expect(canRead(status, 'owner')).toBe(true);
    },
  );

  it.each([DRAFT, PROCESSING, FAILED])(
    'should hide a %s video from everyone else',
    (status) => {
      expect(canRead(status, 'someone-else')).toBe(false);
      expect(canRead(status)).toBe(false);
    },
  );

  it('should let everyone read a ready video', () => {
    expect(canRead(READY, 'someone-else')).toBe(true);
    expect(canRead(READY)).toBe(true);
  });
});
