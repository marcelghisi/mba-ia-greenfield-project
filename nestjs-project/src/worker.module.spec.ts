import { ModulesContainer } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { StorageService } from './storage/storage.service';
import { VideoProcessor } from './videos/processing/video.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  let module: TestingModule;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
  });

  afterAll(async () => {
    await module.close();
  });

  it('should compile with the video processor and the storage', () => {
    expect(module.get(VideoProcessor, { strict: false })).toBeDefined();
    expect(module.get(StorageService, { strict: false })).toBeDefined();
  });

  it('should have no controllers', () => {
    const controllers = [...module.get(ModulesContainer).values()].flatMap(
      ({ controllers }) => [...controllers.values()],
    );

    expect(controllers).toEqual([]);
  });
});
