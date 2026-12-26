import { Throttle } from '@nestjs/throttler';
import { userOrIpTracker } from './user-or-ip.tracker';

const WINDOW_MS = 60_000;

/** Limits a video route per minute, counting by user or, if anonymous, by IP. */
export const VideoThrottle = (limit: number) =>
  Throttle({
    default: { limit, ttl: WINDOW_MS, getTracker: userOrIpTracker },
  });
