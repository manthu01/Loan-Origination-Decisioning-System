import { Module } from '@nestjs/common';
import { HashChainService } from '../common/hash-chain.service';
import { PrismaService } from '../common/prisma.service';
import { DecisionsController } from './decisions.controller';
import { DecisionsService } from './decisions.service';
import { OverrideProposalsService } from './override-proposals.service';

@Module({
  controllers: [DecisionsController],
  providers: [DecisionsService, OverrideProposalsService, PrismaService, HashChainService],
  exports: [DecisionsService],
})
export class DecisionsModule {}
