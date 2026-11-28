import { timingSafeEqual } from 'crypto';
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
 * Two ways to skip the limit, both for the seed and nightly demo reset:
 *
 * - A loopback *socket*: the scripts running inside the orchestrator's own container. The
 *   socket address can't be spoofed from outside. Set INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK=false
 *   wherever visitor traffic can also arrive over loopback: the single-container Hugging
 *   Face deploy, where the console's /api rewrite connects on 127.0.0.1, and local Docker
 *   Desktop, where container-to-host traffic does.
 * - The X-Intake-Bypass header matching INTAKE_RATE_LIMIT_BYPASS_TOKEN, a secret that never
 *   leaves the server. Unset means no token bypass.
 */
export const INTAKE_BYPASS_HEADER = 'x-intake-bypass';

function bypassTokenMatches(header: string | string[] | undefined): boolean {
  const expected = process.env.INTAKE_RATE_LIMIT_BYPASS_TOKEN;
  if (!expected || typeof header !== 'string') return false;
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class IntakeThrottlerGuard extends ThrottlerGuard {
  protected async shouldSkip(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    if (bypassTokenMatches(req.headers?.[INTAKE_BYPASS_HEADER])) return true;
    if (process.env.INTAKE_RATE_LIMIT_EXEMPT_LOOPBACK === 'false') return false;
    return LOOPBACK.has(req.socket?.remoteAddress ?? '');
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    return (req as Request).ip ?? (req as Request).socket?.remoteAddress ?? 'unknown';
  }
}
