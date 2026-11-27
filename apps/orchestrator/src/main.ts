import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { validationPipeOptions } from './common/validation';

// DecisionEvent.id is a Prisma BigInt (chosen for an append-only ledger that must never
// wrap around); JSON.stringify doesn't know how to serialize BigInt natively.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Behind proxies (Caddy -> console /api rewrite) set TRUST_PROXY to the hop count, e.g. 2,
  // so req.ip -- and the intake rate limit -- see the real client instead of the proxy.
  if (process.env.TRUST_PROXY) {
    const hops = Number(process.env.TRUST_PROXY);
    app.set('trust proxy', Number.isNaN(hops) ? process.env.TRUST_PROXY : hops);
  }
  app.use(cookieParser());
  // locally the console is a different port; credentials so the refresh cookie flows
  app.enableCors({ origin: process.env.CONSOLE_ORIGIN ?? true, credentials: true });
  app.useGlobalPipes(new ValidationPipe(validationPipeOptions));
  const port = process.env.PORT ?? 3001;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`orchestrator listening on :${port}`);
}
bootstrap();
