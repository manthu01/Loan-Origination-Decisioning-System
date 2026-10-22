import { UserRole } from '@prisma/client';

/** The authenticated caller, attached to the request by JwtStrategy. Every maker/checker
 * identity in the system comes from here, never from a request body. */
export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
}

export interface AccessTokenPayload {
  sub: string;
  username: string;
  role: UserRole;
}
