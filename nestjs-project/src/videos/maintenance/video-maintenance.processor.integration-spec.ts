import { setTimeout as sleep } from 'node:timers/promises';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../../config/queue.config';
import { QueueModule } from '../../queue/queue.module';
import { VIDEOS_MAINTENANCE_QUEUE } from '../videos.constants';
import { VideoMaintenanceProcessor } from './video-maintenance.processor';
import { VideoMaintenanceService } from './video-maintenance.service';

describe('VideoMaintenanceProcessor (integration)', () => {
  const maintenance = { reconcile: jest.fn(), cleanupAbandoned: jest.fn() };

  function startWorker(): Promise<TestingModule> {
    return Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
        BullModule.registerQueue({ name: VIDEOS_MAINTENANCE_QUEUE }),
      ],
      providers: [
        VideoMaintenanceProcessor,
        { provide: VideoMaintenanceService, useValue: maintenance },
      ],
    })
      .compile()
      .then((module) => module.init());
  }

  const queueOf = (module: TestingModule) =>
    module.get<Queue>(getQueueToken(VIDEOS_MAINTENANCE_QUEUE), {
      strict: false,
    });

  it('should keep two schedules after a restart and run both tasks', async () => {
    const first = await startWorker();
    // hazard: obliterate below erases the whole queue under this prefix.
    expect(queueOf(first).opts.prefix).toBe('test');
    await first.close();

    const second = await startWorker();
    try {
      const schedules = await queueOf(second).getJobSchedulers();
      expect(
        schedules
          .map(({ key, every }) => [key, Number(every)])
          .sort(([a], [b]) => String(a).localeCompare(String(b))),
      ).toEqual([
        ['cleanup-abandoned-uploads', 3_600_000],
        ['reconcile-videos', 300_000],
      ]);
      for (let i = 0; i < 100; i++) {
        const { reconcile, cleanupAbandoned } = maintenance;
        if (reconcile.mock.calls.length && cleanupAbandoned.mock.calls.length) {
          break;
        }
        await sleep(20);
      }
      expect(maintenance.reconcile).toHaveBeenCalled();
      expect(maintenance.cleanupAbandoned).toHaveBeenCalled();
    } finally {
      await queueOf(second).obliterate({ force: true });
      await second.close();
    }
  });
});
