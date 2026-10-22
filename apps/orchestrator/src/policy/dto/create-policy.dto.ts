import { IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { RuleDefinition } from '../../common/rules-engine.types';

export class CreatePolicyDto {
  @IsString()
  @IsNotEmpty()
  version!: string;

  @IsString()
  @IsIn(['PL', 'BL', 'AUTO'])
  product!: string;

  @IsArray()
  rules!: RuleDefinition[];
}

// createdBy/approvedBy are not accepted: the author and approver are the authenticated
// caller (see policy.service.ts).

/** Deliberately empty: with forbidNonWhitelisted, any body field (e.g. a forged
 * `approvedBy`) is a 400 rather than silently ignored. */
export class ActivatePolicyDto {}

export class RejectPolicyDto {
  @IsString()
  @MinLength(10, { message: 'reason must be at least 10 characters' })
  @MaxLength(2000)
  reason!: string;
}

export class SimulatePolicyDto {
  @IsString()
  @IsNotEmpty()
  product!: string;

  @IsArray()
  rules!: RuleDefinition[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50_000)
  sampleSize?: number;
}
