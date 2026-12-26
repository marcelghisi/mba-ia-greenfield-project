import type { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';

let sequence = 0;

/** Saves a video, with its own user and channel, in processing by default. */
export async function saveVideo(
  dataSource: DataSource,
  data: Partial<Omit<Video, 'channel'>> = {},
): Promise<Video> {
  sequence += 1;
  const name = `owner${sequence}`;
  const user = await dataSource
    .getRepository(User)
    .save({ email: `${name}@example.com`, password: 'hash' });
  const channel = await dataSource
    .getRepository(Channel)
    .save({ name, nickname: name, user_id: user.id });
  return dataSource.getRepository(Video).save({
    public_id: `v${sequence}`.padEnd(11, '0'),
    channel_id: channel.id,
    title: 'Férias',
    status: VideoStatus.PROCESSING,
    original_filename: 'ferias.mp4',
    content_type: 'video/mp4',
    size_bytes: 1024,
    ...data,
  });
}
