import 'dotenv/config';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { Channel } from '../../src/channels/entities/channel.entity';
import storageConfig from '../../src/config/storage.config';
import { StorageService } from '../../src/storage/storage.service';
import { getMailpitMessage, getMailpitMessages } from '../../src/test/mailpit';
import { User } from '../../src/users/entities/user.entity';
import type { ListPartsResponseDto } from '../../src/videos/dto/list-parts-response.dto';
import type { SignPartsResponseDto } from '../../src/videos/dto/sign-parts-response.dto';
import type { StartUploadResponseDto } from '../../src/videos/dto/start-upload-response.dto';
import type { VideoResponseDto } from '../../src/videos/dto/video-response.dto';
import { Video, VideoStatus } from '../../src/videos/entities/video.entity';
import { VideoDraftsService } from '../../src/videos/video-drafts.service';
import {
  originalVideoObject,
  thumbnailObject,
} from '../../src/videos/video-objects.util';

const MIB = 1024 ** 2;
const PORT = 3100;
const API = `http://127.0.0.1:${PORT}`;
const PARALLEL_PARTS = 4;
const URLS_PER_BATCH = 100;
const PROCESSING_LIMIT_MS = 5 * 60 * 1000;
const EMAIL = `large-upload-${Date.now()}@example.com`;
const PASSWORD = `Aa1-${crypto.randomUUID()}`;

const seconds = (since: number) => ((Date.now() - since) / 1000).toFixed(1);

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

/** Repeats a short video without encoding it again until it has the size. */
function generateLargeVideo(directory: string, sizeMib: number): string {
  const base = join(directory, 'base.mp4');
  const large = join(directory, 'large.mp4');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-f', 'lavfi'],
    ...['-i', 'testsrc=size=1920x1080:rate=30:duration=4'],
    ...['-vf', 'noise=alls=60:allf=t', '-c:v', 'libx264'],
    ...['-preset', 'ultrafast', '-b:v', '100M', '-pix_fmt', 'yuv420p', base],
  ]);
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-stream_loop', '-1', '-i', base],
    ...['-c', 'copy', '-fs', String(sizeMib * MIB), large],
  ]);
  rmSync(base);
  return large;
}

/** Builds the API apart from dist/, which a running dev server may be using. */
function buildApi(directory: string): string {
  const output = join(directory, 'api');
  execFileSync('npx', [
    ...['tsc', '-p', 'tsconfig.build.json'],
    ...['--outDir', output, '--rootDir', 'src', '--incremental', 'false'],
  ]);
  cpSync('src/mail/templates', join(output, 'mail/templates'), {
    recursive: true,
  });
  return join(output, 'main.js');
}

async function startApi(directory: string): Promise<ChildProcess> {
  const api = spawn(process.execPath, [buildApi(directory)], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      PORT: String(PORT),
      // why: the build lives outside the project, away from node_modules.
      NODE_PATH: join(process.cwd(), 'node_modules'),
      // why: this script runs inside the container, where the public host
      // (localhost) is not the storage.
      STORAGE_PUBLIC_ENDPOINT: storageConfig().endpoint,
    },
  });
  for (let attempt = 0; attempt < 60; attempt++) {
    if (api.exitCode !== null) break;
    if (
      await fetch(API).then(
        () => true,
        () => false,
      )
    )
      return api;
    await sleep(500);
  }
  api.kill();
  throw new Error('The API did not start');
}

/** Samples memory and response time of the API while the file is sent. */
function watchApi(pid: number) {
  const readMemory = () => {
    const status = readFileSync(`/proc/${pid}/status`, 'utf8');
    return Number(/VmRSS:\s+(\d+)/.exec(status)?.[1]) / 1024;
  };
  const result = { startMib: readMemory(), peakMib: 0, slowestMs: 0, calls: 0 };
  let running = true;
  const loop = (async () => {
    while (running) {
      const start = performance.now();
      const res = await fetch(API);
      check(res.ok, `The API answered ${res.status} during the upload`);
      result.slowestMs = Math.max(result.slowestMs, performance.now() - start);
      result.peakMib = Math.max(result.peakMib, readMemory());
      result.calls += 1;
      await sleep(250);
    }
  })();
  // why: the failure is reported by stop(), not as an unhandled rejection.
  loop.catch(() => {});
  return {
    stop: async () => {
      running = false;
      await loop;
      return result;
    },
  };
}

async function call<T>(
  method: string,
  path: string,
  token?: string,
  body?: object,
): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  check(res.ok, `${method} ${path} answered ${res.status}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

async function login(): Promise<string> {
  const credentials = { email: EMAIL, password: PASSWORD };
  await call('POST', '/auth/register', undefined, credentials);
  let confirmation: string | undefined;
  for (let attempt = 0; attempt < 20 && !confirmation; attempt++) {
    const summary = (await getMailpitMessages()).find((message) =>
      message.To.some(({ Address }) => Address === EMAIL),
    );
    if (summary) {
      const { HTML } = await getMailpitMessage(summary.ID);
      confirmation = /token=([\w.-]+)/.exec(HTML)?.[1];
    }
    await sleep(250);
  }
  check(confirmation !== undefined, 'No confirmation e-mail');
  await call('GET', `/auth/confirm-email?token=${confirmation}`);
  const session = await call<{ access_token: string }>(
    'POST',
    '/auth/login',
    undefined,
    credentials,
  );
  return session.access_token;
}

async function read(
  file: FileHandle,
  start: number,
  length: number,
): Promise<Buffer<ArrayBuffer>> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, start);
  return buffer.subarray(0, bytesRead);
}

async function sendFile(
  file: FileHandle,
  token: string,
  upload: StartUploadResponseDto,
): Promise<void> {
  const { public_id, part_count, part_size_bytes } = upload;
  for (let first = 1; first <= part_count; first += URLS_PER_BATCH) {
    const length = Math.min(URLS_PER_BATCH, part_count - first + 1);
    const { parts } = await call<SignPartsResponseDto>(
      'POST',
      `/videos/${public_id}/upload/part-urls`,
      token,
      { part_numbers: Array.from({ length }, (_, index) => first + index) },
    );
    const sendNext = async () => {
      for (let part = parts.shift(); part; part = parts.shift()) {
        const start = (part.part_number - 1) * part_size_bytes;
        const res = await fetch(part.url, {
          method: 'PUT',
          body: await read(file, start, part_size_bytes),
        });
        check(res.ok, `Part ${part.part_number} answered ${res.status}`);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_PARTS }, sendNext));
  }
}

/** Compares the start, the middle and the end of the stored file. */
async function checkPlayback(
  file: FileHandle,
  publicId: string,
  size: number,
): Promise<void> {
  const stream = await fetch(`${API}/videos/${publicId}/stream`, {
    redirect: 'manual',
  });
  check(stream.status === 302, `stream answered ${stream.status}`);
  for (const start of [0, Math.floor(size / 2), size - MIB]) {
    const res = await fetch(stream.headers.get('location')!, {
      headers: { Range: `bytes=${start}-${start + MIB - 1}` },
    });
    const received = Buffer.from(await res.arrayBuffer());
    const expected = await read(file, start, MIB);
    check(
      res.status === 206 && received.equals(expected),
      `The stored file differs near byte ${start}`,
    );
  }
}

async function removeEverythingCreated(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  const dataSource = app.get(DataSource);
  const storage = app.get(StorageService, { strict: false });
  const user = await dataSource.getRepository(User).findOneBy({ email: EMAIL });
  if (user) {
    const videos = await dataSource
      .getRepository(Video)
      .findBy({ channel: { user_id: user.id } });
    for (const { id } of videos) {
      await app.get(VideoDraftsService, { strict: false }).discard(id);
      await storage.deleteObject(originalVideoObject(id));
      await storage.deleteObject(thumbnailObject(id));
      await dataSource.getRepository(Video).delete(id);
    }
    await dataSource.query('DELETE FROM refresh_tokens WHERE user_id = $1', [
      user.id,
    ]);
    await dataSource.query(
      'DELETE FROM verification_tokens WHERE user_id = $1',
      [user.id],
    );
    await dataSource.getRepository(Channel).delete({ user_id: user.id });
    await dataSource.getRepository(User).delete(user.id);
  }
  await app.close();
}

async function verify(directory: string, sizeMib: number): Promise<void> {
  let start = Date.now();
  const file = await open(generateLargeVideo(directory, sizeMib));
  const { size } = await file.stat();
  console.log(
    `file: ${(size / 1024 ** 3).toFixed(2)} GiB in ${seconds(start)}s`,
  );

  const api = await startApi(directory);
  try {
    const token = await login();
    const upload = await call<StartUploadResponseDto>(
      'POST',
      '/videos',
      token,
      {
        filename: 'large.mp4',
        content_type: 'video/mp4',
        size_bytes: size,
      },
    );
    const path = `/videos/${upload.public_id}`;
    const watch = watchApi(api.pid!);
    start = Date.now();
    await sendFile(file, token, upload);
    console.log(`upload: ${upload.part_count} parts in ${seconds(start)}s`);

    const received = await call<ListPartsResponseDto>(
      'GET',
      `${path}/upload/parts`,
      token,
    );
    check(
      received.uploaded_parts.length === upload.part_count,
      'The storage is missing parts',
    );
    start = Date.now();
    await call('POST', `${path}/upload/complete`, token);
    console.log(`complete: ${seconds(start)}s`);

    start = Date.now();
    let video: VideoResponseDto;
    do {
      // why: stays under the limit of 60 requests per minute.
      await sleep(1500);
      video = await call<VideoResponseDto>('GET', path, token);
    } while (
      video.status === VideoStatus.PROCESSING &&
      Date.now() - start < PROCESSING_LIMIT_MS
    );
    console.log(
      `processing: ${video.status} in ${seconds(start)}s (${video.width}x${video.height}, ${video.duration_seconds}s, reason ${video.failure_reason})`,
    );
    const usage = await watch.stop();
    console.log(
      `api: memory ${usage.startMib.toFixed(0)} -> peak ${usage.peakMib.toFixed(0)} MiB, slowest of ${usage.calls} answers ${usage.slowestMs.toFixed(0)} ms`,
    );
    check(video.status === VideoStatus.READY, 'The video is not ready');
    await checkPlayback(file, upload.public_id, size);
    console.log('playback: start, middle and end match the file');
  } finally {
    api.kill();
    await file.close();
  }
}

async function main(): Promise<void> {
  const sizeMib = Number(process.argv[2]);
  check(
    Number.isInteger(sizeMib) && sizeMib >= 50 && sizeMib <= 10_230,
    'Give the size in MiB, from 50 to 10230',
  );
  const directory = mkdtempSync(join(tmpdir(), 'large-upload-'));
  try {
    await verify(directory, sizeMib);
    console.log('OK');
  } finally {
    rmSync(directory, { recursive: true });
    await removeEverythingCreated();
    console.log('cleaned');
  }
}

main().catch((error: Error) => {
  console.error(`FAILED: ${error.message}`);
  process.exitCode = 1;
});
