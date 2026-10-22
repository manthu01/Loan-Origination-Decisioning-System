import { ExecutionContext, ForbiddenException, Injectable, CanActivate } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { UserRole } from '@prisma/client';
import { AuthUser } from './auth.types';
import { IS_PUBLIC_KEY, ROLES_KEY } from './decorators';

const ROLE_LABELS: Record<UserRole, string> = {
  ANALYST: 'Analyst',
  CREDIT_MANAGER: 'Credit Manager',
  POLICY_ADMIN: 'Policy Admin',
  VIEWER: 'Viewer',
};

function isPublic(reflector: Reflector, context: ExecutionContext): boolean {
  return reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]) === true;
}

/** Global: every route needs a valid Bearer access token unless marked @Public(). */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    if (isPublic(this.reflector, context)) return true;
    return super.canActivate(context);
  }
}

/** Global, runs after JwtAuthGuard. Fails closed: an authenticated route with no @Roles
 * metadata is forbidden to everyone, so forgetting the decorator can't open a route up. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (isPublic(this.reflector, context)) return true;

    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (!roles || roles.length === 0) {
      throw new ForbiddenException('this endpoint has no role policy configured');
    }

    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user || !roles.includes(user.role)) {
      throw new ForbiddenException(`Requires ${roles.map((r) => ROLE_LABELS[r]).join(' or ')}`);
    }
    return true;
  }
}
