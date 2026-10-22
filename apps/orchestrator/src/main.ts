import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { validationPipeOptions } from './common/validation';

// DecisionEvent.id is a Prisma BigInt (chosen for an append-only ledger that must never
// wrap around); JSON.stringify doesn't know how to serialize BigInt natively.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function (this: bigint) {
  return this.toString();
};

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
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
