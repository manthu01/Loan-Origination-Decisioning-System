import { Controller, Get, Param, Post } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Roles } from '../auth/decorators';
import { HashChainService } from '../common/hash-chain.service';
import { ReplayService } from './replay.service';

@Controller()
export class AuditController {
  constructor(
    private readonly hashChain: HashChainService,
    private readonly replayService: ReplayService,
  ) {}

  @Get('audit/verify')
  @Roles(UserRole.ANALYST, UserRole.CREDIT_MANAGER, UserRole.POLICY_ADMIN, UserRole.VIEWER)
  verify() {
    return this.hashChain.verifyChain();
  }

  @Post('decisions/:id/replay')
  @Roles(UserRole.ANALYST, UserRole.CREDIT_MANAGER, UserRole.POLICY_ADMIN)
  replay(@Param('id') id: string) {
    return this.replayService.replay(id);
  }
}
