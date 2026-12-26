import type { Server } from 'node:http';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { OptionalAuth } from '../../auth/decorators/optional-auth.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { VideoThrottle } from './video-throttle.decorator';

@Controller()
class ProbeController {
  @Get('video')
  @OptionalAuth()
  @VideoThrottle(2)
  video(): string {
    return 'ok';
  }

  @Get('other')
  other(): string {
    return 'ok';
  }
}

describe('VideoThrottle with the global guards', () => {
  let app: INestApplication<Server>;
  let tokens: Record<'ana' | 'bia', string>;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [
        JwtModule.register({ secret: 'unit-test' }),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1 }]),
      ],
      controllers: [ProbeController],
      // invariant: same registration order as AuthModule.
      providers: [
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    const jwt = module.get(JwtService);
    tokens = { ana: jwt.sign({ sub: 'ana' }), bia: jwt.sign({ sub: 'bia' }) };
  });

  afterEach(async () => {
    await app.close();
  });

  async function get(path: string, token?: string): Promise<number> {
    const call = request(app.getHttpServer()).get(path);
    if (token) {
      call.set('Authorization', `Bearer ${token}`);
    }
    return (await call).status;
  }

  it('should give each user and the anonymous IP a separate limit', async () => {
    expect(await get('/video', tokens.ana)).toBe(200);
    expect(await get('/video', tokens.ana)).toBe(200);
    expect(await get('/video', tokens.ana)).toBe(429);

    expect(await get('/video', tokens.bia)).toBe(200);

    expect(await get('/video')).toBe(200);
    expect(await get('/video')).toBe(200);
    expect(await get('/video')).toBe(429);
  });

  it('should keep the other routes on the default limit shared by IP', async () => {
    expect(await get('/other', tokens.ana)).toBe(200);
    expect(await get('/other', tokens.bia)).toBe(429);
  });
});
