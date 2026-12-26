import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const PG_UNIQUE_VIOLATION = '23505';
const PG_FOREIGN_KEY_VIOLATION = '23503';

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'owner@example.com', password: 'hash' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'owner', nickname: 'owner', user_id: user.id });
  });

  function buildVideo(overrides: Partial<Video> = {}): Video {
    return videoRepository.create({
      public_id: 'abcDEF123-_',
      channel_id: channel.id,
      title: 'Minhas férias',
      original_filename: 'ferias.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      ...overrides,
    });
  }

  it('should default to draft with no processing data', async () => {
    const { id } = await videoRepository.save(buildVideo());

    const found = await videoRepository.findOneByOrFail({ id });

    expect(found).toMatchObject({
      status: VideoStatus.DRAFT,
      failure_reason: null,
      processing_started_at: null,
      duration_seconds: null,
      width: null,
      height: null,
      video_codec: null,
      audio_codec: null,
    });
    expect(found.created_at).toBeInstanceOf(Date);
    expect(found.updated_at).toBeInstanceOf(Date);
  });

  it('should reject a duplicate public_id', async () => {
    await videoRepository.save(buildVideo());

    await expect(videoRepository.save(buildVideo())).rejects.toMatchObject({
      driverError: { code: PG_UNIQUE_VIOLATION },
    });
  });

  it('should reject a channel that does not exist', async () => {
    await expect(
      videoRepository.save(buildVideo({ channel_id: randomUUID() })),
    ).rejects.toMatchObject({
      driverError: { code: PG_FOREIGN_KEY_VIOLATION },
    });
  });

  it('should read the 10GiB limit back as a number', async () => {
    const tenGib = 10 * 1024 ** 3;
    const { id } = await videoRepository.save(
      buildVideo({ size_bytes: tenGib }),
    );

    const found = await videoRepository.findOneByOrFail({ id });

    expect(found.size_bytes).toBe(tenGib);
  });

  it('should hide upload_id unless it is explicitly selected', async () => {
    const { id } = await videoRepository.save(
      buildVideo({ upload_id: 'multipart-1' }),
    );

    const byDefault = await videoRepository.findOneByOrFail({ id });
    const selected = await videoRepository.findOneOrFail({
      where: { id },
      select: { id: true, upload_id: true },
    });

    expect(byDefault.upload_id).toBeUndefined();
    expect(selected.upload_id).toBe('multipart-1');
  });

  it('should load both sides of the channel relation', async () => {
    const { id } = await videoRepository.save(buildVideo());

    const video = await videoRepository.findOneOrFail({
      where: { id },
      relations: ['channel'],
    });
    const owner = await dataSource.getRepository(Channel).findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });

    expect(video.channel.id).toBe(channel.id);
    expect(owner.videos.map((v) => v.id)).toEqual([id]);
  });
});
