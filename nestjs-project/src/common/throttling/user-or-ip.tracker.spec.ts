import { userOrIpTracker } from './user-or-ip.tracker';

describe('userOrIpTracker', () => {
  it('should track an authenticated request by user, ignoring the IP', () => {
    expect(userOrIpTracker({ ip: '10.0.0.1', user: { sub: 'user-1' } })).toBe(
      'user-1',
    );
  });

  it('should track an anonymous request by IP', () => {
    expect(userOrIpTracker({ ip: '10.0.0.1' })).toBe('10.0.0.1');
  });
});
