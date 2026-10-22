import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

const user = { id: 'U-a1', username: 'analyst1', displayName: 'Analyst A', role: 'ANALYST', passwordHash: 'x', createdAt: new Date() };

function setup(record: { revokedAt: Date | null } | null, claimed: number) {
  const prisma = {
    refreshToken: {
      updateMany: jest.fn().mockResolvedValueOnce({ count: claimed }).mockResolvedValue({ count: 3 }),
      findUnique: jest.fn().mockResolvedValue(record ? { ...record, userId: 'U-a1', user } : null),
      create: jest.fn(),
    },
  };
  const service = new AuthService(prisma as any, new JwtService());
  return { prisma, service };
}

describe('AuthService.rotateRefreshToken', () => {
  it('issues a new pair when the presented token is live', async () => {
    const { prisma, service } = setup({ revokedAt: new Date() }, 1);
    const { tokens } = await service.rotateRefreshToken('raw');
    expect(tokens.accessToken).toEqual(expect.any(String));
    expect(prisma.refreshToken.create).toHaveBeenCalled();
  });

  it('treats a token rotated seconds ago as a concurrent refresh: 401, but other sessions survive', async () => {
    const { prisma, service } = setup({ revokedAt: new Date(Date.now() - 2_000) }, 0);
    await expect(service.rotateRefreshToken('raw')).rejects.toThrow(UnauthorizedException);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledTimes(1); // only the claim attempt
  });

  it('treats a token rotated long ago as stolen: revokes every session for the user', async () => {
    const { prisma, service } = setup({ revokedAt: new Date(Date.now() - 60_000) }, 0);
    await expect(service.rotateRefreshToken('raw')).rejects.toThrow(UnauthorizedException);
    expect(prisma.refreshToken.updateMany).toHaveBeenLastCalledWith({
      where: { userId: 'U-a1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('rejects an unknown token without revoking anything', async () => {
    const { prisma, service } = setup(null, 0);
    await expect(service.rotateRefreshToken('raw')).rejects.toThrow(UnauthorizedException);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledTimes(1);
  });
});
