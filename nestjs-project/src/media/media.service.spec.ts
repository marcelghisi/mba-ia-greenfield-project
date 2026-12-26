import { classifyFailure, parseProbeOutput } from './media-output';
import { PermanentMediaError, TemporaryMediaError } from './media.errors';

const SIGNED_URL =
  'http://minio:9000/videos/1/original?X-Amz-Signature=signature-value';

describe('classifyFailure', () => {
  it.each([
    [
      'INVALID_MEDIA',
      `${SIGNED_URL}: Invalid data found when processing input`,
    ],
    [
      'UNSUPPORTED_FORMAT',
      `[hls @ 0x1] Format not on whitelist 'mov,matroska'\n${SIGNED_URL}: Invalid argument`,
    ],
  ])('should treat %s as permanent', (reason, stderr) => {
    const error = classifyFailure(stderr);

    expect(error).toBeInstanceOf(PermanentMediaError);
    expect((error as PermanentMediaError).reason).toBe(reason);
  });

  it.each([
    'Connection refused',
    'Connection timed out',
    'Server returned 403 Forbidden (access denied)',
    'Server returned 404 Not Found',
    'Server returned 5XX Server Error reply',
    'Failed to resolve hostname minio: Name or service not known',
    'Something never seen before',
    '',
  ])('should treat %j as temporary', (stderr) => {
    expect(classifyFailure(stderr)).toBeInstanceOf(TemporaryMediaError);
  });

  it('should not blame the file when the connection dropped midway', () => {
    const error = classifyFailure(
      `[http @ 0x1] Stream ends prematurely at 500, should be 10998\n${SIGNED_URL}: Invalid data found when processing input`,
    );

    expect(error).toBeInstanceOf(TemporaryMediaError);
  });

  it('should not blame the file when frames could not be read', () => {
    const error = classifyFailure(
      `Error while decoding stream #0:0: Invalid data found when processing input\n${SIGNED_URL}: Input/output error`,
    );

    expect(error).toBeInstanceOf(TemporaryMediaError);
  });

  it('should keep signed URLs out of the message', () => {
    const { message } = classifyFailure(`${SIGNED_URL}: Connection refused`);

    expect(message).toBe('[url] Connection refused');
  });
});

describe('parseProbeOutput', () => {
  const VIDEO = {
    codec_type: 'video',
    codec_name: 'h264',
    width: 1920,
    height: 1080,
    disposition: { attached_pic: 0 },
  };
  const MP4 = {
    format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
    duration: '12.500000',
    tags: { major_brand: 'isom' },
  };
  const WEBM = { format_name: 'matroska,webm', duration: '3.0' };
  const parse = (streams: object[], format: object) =>
    parseProbeOutput(JSON.stringify({ streams, format }));
  const reasonOf = (streams: object[], format: object) => {
    try {
      parse(streams, format);
      return 'accepted';
    } catch (error) {
      return (error as PermanentMediaError).reason;
    }
  };

  it('should read the metadata of a video without audio', () => {
    expect(parse([VIDEO], MP4)).toEqual({
      durationSeconds: 12.5,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      audioCodec: null,
    });
  });

  it.each([90, -90, 270])(
    'should swap the dimensions of a video rotated by %d degrees',
    (rotation) => {
      const rotated = { ...VIDEO, side_data_list: [{}, { rotation }] };

      expect(parse([rotated], MP4)).toMatchObject({
        width: 1080,
        height: 1920,
      });
    },
  );

  it('should keep the dimensions of an upside-down video', () => {
    const rotated = { ...VIDEO, side_data_list: [{ rotation: 180 }] };

    expect(parse([rotated], MP4)).toMatchObject({ width: 1920, height: 1080 });
  });

  it('should refuse a file without video, even with a cover image', () => {
    const audio = { codec_type: 'audio', codec_name: 'aac' };
    const cover = { ...VIDEO, disposition: { attached_pic: 1 } };

    expect(reasonOf([], MP4)).toBe('INVALID_MEDIA');
    expect(reasonOf([audio, cover], MP4)).toBe('INVALID_MEDIA');
  });

  it.each([undefined, 'N/A', '0.000000'])(
    'should refuse a video with duration %s',
    (duration) => {
      expect(reasonOf([VIDEO], { ...MP4, duration })).toBe('INVALID_MEDIA');
    },
  );

  it.each(['qt  ', '3gp6', undefined])(
    'should refuse the container brand %j',
    (major_brand) => {
      expect(reasonOf([VIDEO], { ...MP4, tags: { major_brand } })).toBe(
        'UNSUPPORTED_FORMAT',
      );
    },
  );

  it.each([
    ['vp8', 'vorbis', 'accepted'],
    ['vp9', 'opus', 'accepted'],
    ['av1', 'opus', 'accepted'],
    ['h264', 'opus', 'UNSUPPORTED_FORMAT'],
    ['vp9', 'aac', 'UNSUPPORTED_FORMAT'],
  ])('should tell WebM from MKV with %s and %s', (video, audio, expected) => {
    const streams = [
      { ...VIDEO, codec_name: video },
      { codec_type: 'audio', codec_name: audio },
    ];

    expect(reasonOf(streams, WEBM)).toBe(expected);
  });
});
