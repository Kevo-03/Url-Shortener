import { NestFactory } from '@nestjs/core';
import { VersioningType } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ENV_VAR } from './config/app.config';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Needed for the real client IP (rate limits) behind a reverse proxy.
  app.set('trust proxy', ENV_VAR.TRUST_PROXY);
  // Run shutdown hooks on SIGTERM/SIGINT: flushes buffered clicks, closes the DB pool.
  app.enableShutdownHooks();
  app.enableVersioning({
    type: VersioningType.URI,
  });

  await app.listen(ENV_VAR.PORT || 3000);
}
bootstrap();
