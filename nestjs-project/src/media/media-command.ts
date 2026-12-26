import { spawn } from 'node:child_process';
import { TemporaryMediaError } from './media.errors';

const MAX_STDOUT_BYTES = 20 * 1024 ** 2;
const MAX_STDERR_CHARS = 16 * 1024;

export interface CommandResult {
  exitCode: number;
  stdout: Buffer;
  stderr: string;
}

/** Runs a program without a shell; rejects only when it could not finish. */
export function runCommand(
  program: string,
  args: string[],
  timeoutMs: number,
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      // why: the program reads files sent by users and needs no app secret.
      env: { PATH: process.env.PATH },
    });
    const chunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_STDOUT_BYTES) {
        child.kill('SIGKILL');
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      stderr = (stderr + text).slice(-MAX_STDERR_CHARS);
    });
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(
        new TemporaryMediaError(
          `${program} could not start (${error.code ?? 'unknown'})`,
        ),
      ),
    );
    child.on('close', (exitCode, signal) => {
      if (exitCode === null) {
        reject(
          new TemporaryMediaError(
            `${program} was stopped by ${signal ?? 'a signal'} (limit: ${timeoutMs} ms)`,
          ),
        );
        return;
      }
      resolve({ exitCode, stdout: Buffer.concat(chunks), stderr });
    });
  });
}
