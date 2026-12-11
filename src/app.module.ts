import { Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { RateLimitStore } from './rate-limit/rate-limit.store';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UrlsModule } from './url-shortener/url-shortener.module';
import { AdminModule } from './admin/admin.module';
import { RedisModule } from '@nestjs-modules/ioredis';
import { ConfigModule } from '@nestjs/config';
import { ENV_VAR } from './config/app.config';
import { DatabaseModule } from './database/database.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [`.env.${process.env.NODE_ENV || 'development'}`, '.env'],
    }),

    // Postgres: source of truth.
    DatabaseModule,

    // Redis: cache only. Fail fast instead of queueing commands while Redis is
    // down, so requests fall back to Postgres rather than hanging.
    RedisModule.forRoot({
      type: 'single',
      url: ENV_VAR.REDIS_URI,
      options: {
        enableOfflineQueue: false,
        maxRetriesPerRequest: 1,
        commandTimeout: 500,
      },
    }),

    // Per-IP rate limits for every route; tighter per-route limits use @Throttle.
    ThrottlerModule.forRootAsync({
      imports: [RateLimitModule],
      inject: [RateLimitStore],
      useFactory: (storage: RateLimitStore) => ({
        throttlers: [{ name: 'default', ttl: ENV_VAR.RATE_LIMIT_WINDOW_MS, limit: ENV_VAR.RATE_LIMIT_DEFAULT }],
        storage,
        skipIf: () => !ENV_VAR.RATE_LIMIT_ENABLED,
      }),
    }),

    // Before UrlsModule: its catch-all GET /:code would otherwise also match /admin.
    AdminModule,
    UrlsModule,
  ],
  controllers: [AppController],
  providers: [AppService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true })
    }],
})

export class AppModule { }
