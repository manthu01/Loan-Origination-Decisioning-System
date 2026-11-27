import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';

/** Per-IP limit on the public intake endpoint (POST /applications). */
export const INTAKE_RATE_LIMIT_PER_MINUTE = Number(process.env.INTAKE_RATE_LIMIT_PER_MINUTE ?? 20);

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * The client is keyed on req.ip, which honours Express's `trust proxy` (TRUST_PROXY in
 * main.ts) -- behind Caddy and the console's /api rewrite that's the real visitor, not
 * the proxy, so one busy visitor can't exhaust the limit for everyone.
 *
 * Requests arriving on a loopback *socket* skip the limit: that's the seed and nightly
 * demo reset running inside the orchestrator's own container. This checks the socket's
 * address, never a forwarded header, so it can't be spoofed from outside. Set
 * INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK=false to limit loopback too (tests, and local Docker
 * Desktop, where container-to-host traffic arrives from 127.0.0.1).
 */
@Injectable()
export class IntakeThrottlerGuard extends ThrottlerGuard {
  protected async shouldSkip(context: ExecutionContext): Promise<boolean> {
    if (process.env.INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK === 'false') return false;
    const req = context.switchToHttp().getRequest<Request>();
    return LOOPBACK.has(req.socket?.remoteAddress ?? '');
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    return (req as Request).ip ?? (req as Request).socket?.remoteAddress ?? 'unknown';
  }
}
