import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, Roles } from '../auth/decorators';
import { PolicySimulatorService } from './policy-simulator.service';
import { PolicyService } from './policy.service';
import { ActivatePolicyDto, CreatePolicyDto, RejectPolicyDto, SimulatePolicyDto } from './dto/create-policy.dto';

const DEFAULT_SAMPLE_SIZE = 10_000;

const ALL_ROLES = [UserRole.ANALYST, UserRole.CREDIT_MANAGER, UserRole.POLICY_ADMIN, UserRole.VIEWER];

@Controller('policy')
export class PolicyController {
  constructor(
    private readonly policyService: PolicyService,
    private readonly simulator: PolicySimulatorService,
  ) {}

  @Post()
  @Roles(UserRole.POLICY_ADMIN)
  create(@Body() dto: CreatePolicyDto, @CurrentUser() user: AuthUser) {
    return this.policyService.createDraft(dto, user);
  }

  @Get()
  @Roles(...ALL_ROLES)
  list(@Query('product') product?: string, @Query('status') status?: string) {
    return this.policyService.list(product, status);
  }

  @Get('active')
  @Roles(...ALL_ROLES)
  active(@Query('product') product: string) {
    return this.policyService.findActive(product);
  }

  @Get(':version')
  @Roles(...ALL_ROLES)
  get(@Param('version') version: string) {
    return this.policyService.findByVersion(version);
  }

  @Post(':version/activate')
  @HttpCode(200)
  @Roles(UserRole.CREDIT_MANAGER)
  activate(@Param('version') version: string, @CurrentUser() user: AuthUser, @Body() _body: ActivatePolicyDto) {
    return this.policyService.activate(version, user);
  }

  @Post(':version/reject')
  @HttpCode(200)
  @Roles(UserRole.CREDIT_MANAGER)
  reject(@Param('version') version: string, @CurrentUser() user: AuthUser, @Body() dto: RejectPolicyDto) {
    return this.policyService.reject(version, user, dto.reason);
  }

  // A credit manager reviewing a draft needs to see its projected impact too, so the
  // simulator (read-only, writes nothing) is open to both sides of the maker-checker pair.
  @Post('simulate')
  @HttpCode(200)
  @Roles(UserRole.POLICY_ADMIN, UserRole.CREDIT_MANAGER)
  async simulate(@Body() dto: SimulatePolicyDto) {
    const sampleSize = dto.sampleSize ?? DEFAULT_SAMPLE_SIZE;
    const records = await this.policyService.getSimulationRecords(dto.product, sampleSize);
    return this.simulator.simulate({ policyVersion: 'draft', product: dto.product, rules: dto.rules }, records);
  }
}
