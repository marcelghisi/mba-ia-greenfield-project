import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import { QueueModule } from './queue.module';

describe('QueueModule', () => {
  it('should compile and give registered queues the configured connection', async () => {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
        BullModule.registerQueue({ name: 'any' }),
      ],
    }).compile();

    const { host, port, prefix } = queueConfig();
    expect(module.get<Queue>(getQueueToken('any')).opts).toMatchObject({
      connection: { host, port },
      prefix,
    });
    await module.close();
  });
});
