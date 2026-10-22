import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

// No proposedBy/approvedBy fields: identities come from the JWT, and the global
// ValidationPipe (forbidNonWhitelisted) rejects a body that tries to send them.

export class ProposeOverrideDto {
  @IsIn(['APPROVE', 'DECLINE'])
  proposedOutcome!: 'APPROVE' | 'DECLINE';

  @IsString()
  @MinLength(10, { message: 'justification must be at least 10 characters -- "looks fine" is not a reason' })
  @MaxLength(2000)
  justification!: string;
}

export class ReviewOverrideDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
