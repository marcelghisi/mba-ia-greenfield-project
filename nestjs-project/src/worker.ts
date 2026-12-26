import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { StorageService } from './storage/storage.service';
import { WorkerModule } from './worker.module';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // why: on SIGTERM the worker finishes the current video before leaving; a
  // video cut short is delivered again by the queue.
  app.enableShutdownHooks();
  await app.get(StorageService, { strict: false }).ensureBuckets();
  new Logger('Worker').log('Waiting for videos');
}
void bootstrap();
