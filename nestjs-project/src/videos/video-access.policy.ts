import { Injectable } from '@nestjs/common';
import { Video, VideoStatus } from './entities/video.entity';

export type VideoForAccess = Pick<Video, 'status'> & {
  channel: Pick<Video['channel'], 'user_id'>;
};

/**
 * Single place that decides who may read a video.
 * invariant: every read route asks here, so Phase 04 adds visibility
 * (public, unlisted) by changing only this class.
 */
@Injectable()
export class VideoAccessPolicy {
  /** userId is undefined for an anonymous request. */
  canRead(video: VideoForAccess, userId: string | undefined): boolean {
    return video.status === VideoStatus.READY || this.isOwner(video, userId);
  }

  private isOwner(video: VideoForAccess, userId: string | undefined): boolean {
    return userId !== undefined && video.channel.user_id === userId;
  }
}
