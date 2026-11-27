import { createHash, randomBytes } from 'crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { ACCESS_TOKEN_TTL, jwtAccessSecret, REFRESH_TOKEN_TTL_MS } from './auth.config';
import { AccessTokenPayload, AuthUser } from './auth.types';

export const BCRYPT_ROUNDS = 12;

// A rotated-away token presented again within this window is treated as two requests
// from the same browser racing (two tabs loading at once), not as theft: that caller
// just gets a 401 and retries with the cookie the winner set.
const CONCURRENT_ROTATION_GRACE_MS = 10_000;

// Compared against when the username doesn't exist, so a login attempt takes the same
// time whether or not the account is real (no username enumeration by timing).
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function toAuthUser(user: User): AuthUser {
  return { id: user.id, username: user.username, displayName: user.displayName, role: user.role };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async validateCredentials(username: string, password: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { username } });
    const valid = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !valid) throw new UnauthorizedException('Incorrect username or password.');
    return user;
  }

  findByUsername(username: string) {
    return this.prisma.user.findUnique({ where: { username } });
  }

  async issueTokens(user: User): Promise<IssuedTokens> {
    const payload: AccessTokenPayload = { sub: user.id, username: user.username, role: user.role };
    const accessToken = this.jwt.sign(payload, { secret: jwtAccessSecret(), expiresIn: ACCESS_TOKEN_TTL });

    const refreshToken = randomBytes(48).toString('hex');
    const refreshTokenExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
    await this.prisma.refreshToken.create({
      data: { userId: user.id, tokenHash: hashToken(refreshToken), expiresAt: refreshTokenExpiresAt },
    });
    return { accessToken, refreshToken, refreshTokenExpiresAt };
  }

  /** Single-use rotation. The claim is one conditional UPDATE on `revokedAt: null`, so two
   * concurrent refreshes with the same cookie can't both succeed. Presenting a token that
   * was rotated away longer ago than the grace window means it was copied somewhere --
   * every session for that user is revoked. */
  async rotateRefreshToken(rawToken: string): Promise<{ user: User; tokens: IssuedTokens }> {
    const tokenHash = hashToken(rawToken);
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { revokedAt: new Date() },
    });

    const record = await this.prisma.refreshToken.findUnique({ where: { tokenHash }, include: { user: true } });
    if (count === 0) {
      if (record?.revokedAt && Date.now() - record.revokedAt.getTime() > CONCURRENT_ROTATION_GRACE_MS) {
        await this.prisma.refreshToken.updateMany({
          where: { userId: record.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      throw new UnauthorizedException('Session expired. Please sign in again.');
    }

    return { user: record!.user, tokens: await this.issueTokens(record!.user) };
  }

  async revokeRefreshToken(rawToken: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
