import { Inject, Injectable } from '@nestjs/common';
import { runCommand } from './media-command';
import {
  classifyFailure,
  parseProbeOutput,
  type VideoMetadata,
} from './media-output';
import { MEDIA_COMMAND_TIMEOUT_MS, THUMBNAIL_WIDTH } from './media.constants';
import { PermanentMediaError } from './media.errors';

// hazard: a playlist renamed to .mp4 would make FFmpeg open any address
// written inside it, reaching internal services; only these formats and
// protocols are allowed.
const SAFE_INPUT_ARGS = [
  '-format_whitelist',
  'mov,matroska',
  '-protocol_whitelist',
  'http,https,tcp,tls',
];

const PROBE_FIELDS = [
  'format=format_name,duration',
  'format_tags=major_brand',
  'stream=codec_type,codec_name,width,height',
  'stream_disposition=attached_pic',
  'stream_side_data=rotation',
].join(':');

@Injectable()
export class MediaService {
  constructor(
    @Inject(MEDIA_COMMAND_TIMEOUT_MS) private readonly timeoutMs: number,
  ) {}

  async probe(url: string): Promise<VideoMetadata> {
    const output = await this.run('ffprobe', [
      ...['-v', 'error', ...SAFE_INPUT_ARGS],
      ...['-show_entries', PROBE_FIELDS, '-of', 'json', url],
    ]);
    return parseProbeOutput(output.toString('utf8'));
  }

  /** Returns a JPEG of the frame at 10% of the video. */
  async thumbnail(url: string, durationSeconds: number): Promise<Buffer> {
    const image = await this.extractFrame(url, durationSeconds * 0.1);
    if (image.length > 0) return image;

    // why: in a video with a single frame there is nothing after 10%.
    const firstFrame = await this.extractFrame(url, 0);
    if (firstFrame.length > 0) return firstFrame;
    throw new PermanentMediaError('INVALID_MEDIA', 'no frame to extract');
  }

  private extractFrame(url: string, atSeconds: number): Promise<Buffer> {
    return this.run('ffmpeg', [
      ...['-v', 'error', '-nostdin', ...SAFE_INPUT_ARGS],
      ...['-ss', atSeconds.toFixed(3), '-i', url],
      ...['-frames:v', '1', '-vf', `scale=${THUMBNAIL_WIDTH}:-2`],
      ...['-f', 'mjpeg', 'pipe:1'],
    ]);
  }

  private async run(program: string, args: string[]): Promise<Buffer> {
    const result = await runCommand(program, args, this.timeoutMs);
    // hazard: when the connection drops while reading frames, ffmpeg still
    // exits with 0 and no image, reporting the problem only in stderr.
    const failedSilently = result.stdout.length === 0 && result.stderr !== '';
    if (result.exitCode !== 0 || failedSilently) {
      throw classifyFailure(result.stderr);
    }
    return result.stdout;
  }
}
