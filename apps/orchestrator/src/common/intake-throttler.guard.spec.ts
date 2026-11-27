import { ExecutionContext } from '@nestjs/common';
import { IntakeThrottlerGuard } from './intake-throttler.guard';

// shouldSkip/getTracker are protected; the guard's constructor deps aren't needed for them
const guard = Object.create(IntakeThrottlerGuard.prototype) as {
  shouldSkip(ctx: ExecutionContext): Promise<boolean>;
  getTracker(req: Record<string, unknown>): Promise<string>;
};

function contextFor(req: Record<string, unknown>) {
  return { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

describe('IntakeThrottlerGuard', () => {
  it.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('skips the limit for a loopback socket (%s): the in-container seed', async (addr) => {
    expect(await guard.shouldSkip(contextFor({ socket: { remoteAddress: addr } }))).toBe(true);
  });

  it('limits loopback too when INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK=false', async () => {
    process.env.INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK = 'false';
    try {
      expect(await guard.shouldSkip(contextFor({ socket: { remoteAddress: '127.0.0.1' } }))).toBe(false);
    } finally {
      delete process.env.INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK;
    }
  });

  it('does not skip for a remote socket, even when a forwarded header claims loopback', async () => {
    const req = { socket: { remoteAddress: '172.18.0.5' }, headers: { 'x-forwarded-for': '127.0.0.1' }, ip: '127.0.0.1' };
    expect(await guard.shouldSkip(contextFor(req))).toBe(false);
  });

  it('keys clients on req.ip (the trust-proxy-resolved client), not the proxy socket', async () => {
    expect(await guard.getTracker({ ip: '203.0.113.9', socket: { remoteAddress: '172.18.0.5' } })).toBe('203.0.113.9');
  });
});
