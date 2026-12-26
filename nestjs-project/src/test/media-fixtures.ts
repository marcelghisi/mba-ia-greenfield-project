import { execFileSync } from 'node:child_process';

const PICTURE = 'testsrc=size=320x240:rate=10';
const H264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'];

/** Generates a small video with the real FFmpeg, so no binary is versioned. */
export function generateVideo(
  path: string,
  options: {
    codecArgs?: string[];
    audioCodec?: string;
    seconds?: number;
  } = {},
): void {
  const { codecArgs = H264, audioCodec, seconds = 2 } = options;
  const audioInput = audioCodec
    ? ['-f', 'lavfi', '-i', `sine=duration=${seconds}`]
    : [];
  const audioOutput = audioCodec ? ['-c:a', audioCodec, '-shortest'] : [];
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y'],
    ...['-f', 'lavfi', '-i', `${PICTURE}:duration=${seconds}`],
    ...audioInput,
    ...codecArgs,
    ...audioOutput,
    path,
  ]);
}

export const VP9 = [
  ...['-c:v', 'libvpx-vp9'],
  ...['-deadline', 'realtime', '-cpu-used', '8'],
];
