import { Body, Controller, Get, HttpCode, Param, ParseEnumPipe, Post, Query } from '@nestjs/common';
import { OverrideProposalStatus, UserRole } from '@prisma/client';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { DecisionsService } from './decisions.service';
import { ProposeOverrideDto, ReviewOverrideDto } from './dto/override-proposal.dto';
import { OverrideProposalsService } from './override-proposals.service';

@Controller()
export class DecisionsController {
  constructor(
    private readonly decisionsService: DecisionsService,
    private readonly overrides: OverrideProposalsService,
  ) {}

  @Get('decisions/stats')
  @Roles(UserRole.ANALYST, UserRole.CREDIT_MANAGER, UserRole.POLICY_ADMIN, UserRole.VIEWER)
  stats(@Query('product') product?: string, @Query('days') days?: string) {
    return this.decisionsService.stats(product, days ? Number(days) : undefined);
  }

  @Post('decisions/:id/override-proposals')
  @Roles(UserRole.ANALYST)
  propose(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: ProposeOverrideDto) {
    return this.overrides.propose(id, user, dto);
  }

  @Get('override-proposals')
  @Roles(UserRole.ANALYST, UserRole.CREDIT_MANAGER)
  listProposals(
    @Query('status', new ParseEnumPipe(OverrideProposalStatus, { optional: true })) status?: OverrideProposalStatus,
    @Query('decisionId') decisionId?: string,
  ) {
    return this.overrides.list({ status, decisionId });
  }

  @Post('override-proposals/:id/approve')
  @HttpCode(200)
  @Roles(UserRole.CREDIT_MANAGER)
  approve(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: ReviewOverrideDto) {
    return this.overrides.approve(id, user, dto);
  }

  @Post('override-proposals/:id/reject')
  @HttpCode(200)
  @Roles(UserRole.CREDIT_MANAGER)
  reject(@Param('id') id: string, @CurrentUser() user: AuthUser, @Body() dto: ReviewOverrideDto) {
    return this.overrides.reject(id, user, dto);
  }
}
