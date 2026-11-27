import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { ApplicationsModule } from './applications/applications.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { DecisionsModule } from './decisions/decisions.module';
import { HealthController } from './health.controller';
import { PolicyModule } from './policy/policy.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // only supplies defaults + in-memory storage; throttling is applied per route (login,
    // demo-login, intake), never globally. In-memory is per process -- fine for the single
    // orchestrator instance this runs as, a Redis store would be needed to scale out.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 60 }]),
    AuthModule,
    PolicyModule,
    DecisionsModule,
    ApplicationsModule,
    AuditModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
