import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateVideo, VP9 } from '../test/media-fixtures';
import { DEFAULT_MEDIA_COMMAND_TIMEOUT_MS } from './media.constants';
import { PermanentMediaError, TemporaryMediaError } from './media.errors';
import { MediaService } from './media.service';

describe('MediaService (integration)', () => {
  const service = new MediaService(DEFAULT_MEDIA_COMMAND_TIMEOUT_MS);
  let directory: string;
  let server: Server;
  let baseUrl: string;
  let requested: string[];

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'media-'));
    server = createServer((request, response) =>
      serve(request.url!.slice(1), request.headers.range, response),
    );
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    generateVideo(file('video.mp4'), { audioCodec: 'aac' });
    generateVideo(file('silent.mp4'));
    generateVideo(file('large.mp4'), {
      codecArgs: [
        ...['-s', '1280x720', '-c:v', 'libx264'],
        ...['-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
      ],
      seconds: 8,
    });
    generateVideo(file('single-frame.mp4'), { seconds: 0.1 });
    generateVideo(file('video.webm'), {
      codecArgs: VP9,
      audioCodec: 'libopus',
    });
    generateVideo(file('video.mov'));
    generateVideo(file('video.mkv'));
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-i', file('silent.mp4'), '-c', 'copy'],
      ...['-metadata:s:v', 'rotate=90', file('portrait.mp4')],
    ]);
    writeFileSync(file('text.mp4'), 'this is not a video');
    writeFileSync(
      file('playlist.mp4'),
      `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n${baseUrl}/internal.ts\n#EXT-X-ENDLIST\n`,
    );
  });

  beforeEach(() => {
    requested = [];
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true });
  });

  function file(name: string): string {
    return join(directory, name);
  }

  function serve(
    name: string,
    range: string | undefined,
    response: ServerResponse,
  ): void {
    requested.push(name);
    if (name === 'hang') return;
    if (name === 'internal.ts' || name === 'missing') {
      response.writeHead(404).end();
      return;
    }
    const content = readFileSync(
      file({ cut: 'video.mp4', 'cut-frames': 'large.mp4' }[name] ?? name),
    );
    const start = Number(/bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0);
    // why: the index sits at the end of the file, so 'cut-frames' lets the
    // video open and drops the connection only while reading the frames.
    const isCut =
      name === 'cut' || (name === 'cut-frames' && start < content.length * 0.9);
    response.writeHead(range ? 206 : 200, {
      'Accept-Ranges': 'bytes',
      'Content-Length': content.length - start,
      ...(range && {
        'Content-Range': `bytes ${start}-${content.length - 1}/${content.length}`,
      }),
    });
    if (isCut) {
      response.write(
        content.subarray(start, start + (name === 'cut' ? 500 : 40_000)),
        () => response.destroy(),
      );
      return;
    }
    response.end(content.subarray(start));
  }

  function measure(image: Buffer): string {
    const args = ['-v', 'error', '-show_entries'];
    return execFileSync(
      'ffprobe',
      [...args, 'stream=codec_name,width,height', '-of', 'csv=p=0', '-'],
      { input: image },
    )
      .toString()
      .trim();
  }

  describe('probe', () => {
    it.each([
      ['video.mp4', 'h264', 'aac'],
      ['silent.mp4', 'h264', null],
      ['video.webm', 'vp9', 'opus'],
    ])('should read %s', async (name, videoCodec, audioCodec) => {
      const metadata = await service.probe(`${baseUrl}/${name}`);

      expect(metadata).toMatchObject({
        width: 320,
        height: 240,
        videoCodec,
        audioCodec,
      });
      expect(metadata.durationSeconds).toBeCloseTo(2, 1);
    });

    it('should report a phone portrait video as it is displayed', async () => {
      await expect(
        service.probe(`${baseUrl}/portrait.mp4`),
      ).resolves.toMatchObject({ width: 240, height: 320 });
    });

    it.each([
      ['text.mp4', 'INVALID_MEDIA'],
      ['video.mov', 'UNSUPPORTED_FORMAT'],
      ['video.mkv', 'UNSUPPORTED_FORMAT'],
    ])('should refuse %s for good as %s', async (name, reason) => {
      const error: unknown = await service
        .probe(`${baseUrl}/${name}`)
        .catch((failure: unknown) => failure);

      expect(error).toBeInstanceOf(PermanentMediaError);
      expect((error as PermanentMediaError).reason).toBe(reason);
    });

    it.each(['missing', 'cut'])(
      'should treat a failed read (%s) as temporary',
      async (name) => {
        await expect(
          service.probe(`${baseUrl}/${name}`),
        ).rejects.toBeInstanceOf(TemporaryMediaError);
      },
    );

    it('should treat an unreachable address as temporary', async () => {
      await expect(
        service.probe('http://127.0.0.1:1/video.mp4'),
      ).rejects.toBeInstanceOf(TemporaryMediaError);
    });

    it('should stop a command that exceeds the time limit', async () => {
      const impatient = new MediaService(300);

      const error: unknown = await impatient
        .probe(`${baseUrl}/hang`)
        .catch((failure: unknown) => failure);

      expect(error).toBeInstanceOf(TemporaryMediaError);
      expect((error as Error).message).toContain('SIGKILL');
    });
  });

  it('should never open an address written inside the file', async () => {
    const url = `${baseUrl}/playlist.mp4`;

    await expect(service.probe(url)).rejects.toBeInstanceOf(
      PermanentMediaError,
    );
    await expect(service.thumbnail(url, 2)).rejects.toBeInstanceOf(
      PermanentMediaError,
    );
    expect(requested).toContain('playlist.mp4');
    expect(requested).not.toContain('internal.ts');
  });

  describe('thumbnail', () => {
    it.each([
      ['video.mp4', 2, 'mjpeg,640,480'],
      ['video.webm', 2, 'mjpeg,640,480'],
      ['portrait.mp4', 2, 'mjpeg,640,854'],
      ['single-frame.mp4', 0.1, 'mjpeg,640,480'],
    ])('should create a JPEG from %s', async (name, duration, expected) => {
      const image = await service.thumbnail(`${baseUrl}/${name}`, duration);

      expect(measure(image)).toBe(expected);
    });

    it('should not blame the file when the connection drops while reading frames', async () => {
      await expect(
        service.thumbnail(`${baseUrl}/cut-frames`, 8),
      ).rejects.toBeInstanceOf(TemporaryMediaError);
    });

    it('should refuse a file that is not a video', async () => {
      await expect(
        service.thumbnail(`${baseUrl}/text.mp4`, 2),
      ).rejects.toBeInstanceOf(PermanentMediaError);
    });
  });
});
