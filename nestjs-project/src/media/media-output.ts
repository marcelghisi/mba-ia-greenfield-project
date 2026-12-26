import { PermanentMediaError, TemporaryMediaError } from './media.errors';

export interface VideoMetadata {
  durationSeconds: number;
  /** Size as displayed, with the rotation recorded by phones applied. */
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string | null;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
}

interface ProbeOutput {
  streams?: ProbeStream[];
  format?: {
    format_name?: string;
    duration?: string;
    tags?: { major_brand?: string };
  };
}

const WEBM_VIDEO_CODECS = ['vp8', 'vp9', 'av1'];
const WEBM_AUDIO_CODECS = ['opus', 'vorbis'];

/**
 * Turns the stderr of a failed command into an error.
 * hazard: a connection lost midway also prints "Invalid data found", so the
 * network check comes first; otherwise a good video would fail for good.
 */
export function classifyFailure(
  stderr: string,
): PermanentMediaError | TemporaryMediaError {
  const detail = redactUrls(stderr).trim() || 'no error output';
  if (/Stream ends prematurely|Input\/output error/i.test(stderr)) {
    return new TemporaryMediaError(detail);
  }
  if (/Format not on whitelist/i.test(stderr)) {
    return new PermanentMediaError('UNSUPPORTED_FORMAT', detail);
  }
  if (/Invalid data found when processing input/i.test(stderr)) {
    return new PermanentMediaError('INVALID_MEDIA', detail);
  }
  // why: an unknown failure is retried; the attempt limit still ends it.
  return new TemporaryMediaError(detail);
}

/** hazard: signed URLs give access to the file and must not reach the logs. */
export function redactUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, '[url]');
}

export function parseProbeOutput(json: string): VideoMetadata {
  const { streams = [], format = {} } = JSON.parse(json) as ProbeOutput;
  // why: a cover image inside an audio file is also listed as a video stream.
  const video = streams.find(
    (stream) =>
      stream.codec_type === 'video' && !stream.disposition?.attached_pic,
  );
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const durationSeconds = Number(format.duration);

  if (!video?.codec_name || !video.width || !video.height) {
    throw new PermanentMediaError('INVALID_MEDIA', 'no video stream');
  }
  const audioCodec = audio?.codec_name ?? null;
  assertSupportedFormat(format, video.codec_name, audioCodec);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new PermanentMediaError('INVALID_MEDIA', 'no duration');
  }

  const rotation =
    video.side_data_list?.find((data) => data.rotation !== undefined)
      ?.rotation ?? 0;
  const isSideways = Math.abs(rotation) % 180 === 90;
  return {
    durationSeconds,
    width: isSideways ? video.height : video.width,
    height: isSideways ? video.width : video.height,
    videoCodec: video.codec_name,
    audioCodec,
  };
}

// why: ffprobe reports MP4 and MOV as one format, and WebM and MKV as another.
function assertSupportedFormat(
  format: NonNullable<ProbeOutput['format']>,
  videoCodec: string,
  audioCodec: string | null,
): void {
  const names = format.format_name?.split(',') ?? [];
  const brand = format.tags?.major_brand?.trim().toLowerCase();
  const isMp4 =
    names.includes('mp4') &&
    brand !== undefined &&
    brand !== 'qt' &&
    !brand.startsWith('3g');
  const isWebm =
    names.includes('webm') &&
    WEBM_VIDEO_CODECS.includes(videoCodec) &&
    (audioCodec === null || WEBM_AUDIO_CODECS.includes(audioCodec));

  if (!isMp4 && !isWebm) {
    throw new PermanentMediaError(
      'UNSUPPORTED_FORMAT',
      `${names.join(',')} (brand ${brand ?? 'none'}, video ${videoCodec}, audio ${audioCodec ?? 'none'})`,
    );
  }
}
