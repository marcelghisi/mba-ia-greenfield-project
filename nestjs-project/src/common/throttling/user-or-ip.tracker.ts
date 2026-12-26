interface TrackedRequest {
  ip?: string;
  user?: { sub: string };
}

// invariant: JwtAuthGuard is registered before ThrottlerGuard, so request.user
// is already filled in here.
export function userOrIpTracker(request: TrackedRequest): string {
  return request.user?.sub ?? request.ip ?? 'unknown';
}
