import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import { IsNotEmpty, IsString } from 'class-validator';
import type { CookieOptions, Request, Response } from 'express';
import { REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from './auth.config';
import { AuthService, IssuedTokens, toAuthUser } from './auth.service';
import { AuthUser } from './auth.types';
import { CurrentUser, Public, Roles } from './decorators';

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  username!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;
}

function refreshCookieOptions(maxAge: number): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    // The console reaches the API on its own origin (a /api rewrite in production, and
    // localhost:3000 -> localhost:3001 is still same-site locally), so the cookie never
    // needs to travel cross-site -- strict is safe and closes off CSRF on /auth/refresh.
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge,
  };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private setRefreshCookie(res: Response, tokens: IssuedTokens) {
    res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, refreshCookieOptions(tokens.refreshTokenExpiresAt.getTime() - Date.now()));
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 15 * 60_000 } })
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    const user = await this.authService.validateCredentials(dto.username, dto.password);
    const tokens = await this.authService.issueTokens(user);
    this.setRefreshCookie(res, tokens);
    return { accessToken: tokens.accessToken, user: toAuthUser(user) };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const raw = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (!raw) throw new UnauthorizedException('No session to refresh.');
    const { user, tokens } = await this.authService.rotateRefreshToken(raw);
    this.setRefreshCookie(res, tokens);
    return { accessToken: tokens.accessToken, user: toAuthUser(user) };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const raw = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (raw) await this.authService.revokeRefreshToken(raw);
    res.clearCookie(REFRESH_COOKIE_NAME, { path: REFRESH_COOKIE_PATH });
    return { message: 'Signed out.' };
  }

  @Get('me')
  @Roles(UserRole.ANALYST, UserRole.CREDIT_MANAGER, UserRole.POLICY_ADMIN, UserRole.VIEWER)
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}
