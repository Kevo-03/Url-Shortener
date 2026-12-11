import { Module, ValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UrlsModule } from './url-shortener/url-shortener.module';
import { RedisModule } from '@nestjs-modules/ioredis';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ENV_VAR } from './config/app.config';
import { databaseOptions } from './config/database.config';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [`.env.${process.env.NODE_ENV || 'development'}`, '.env'],
    }),

    // Postgres: source of truth.
    TypeOrmModule.forRoot(databaseOptions),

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

    UrlsModule,
  ],
  controllers: [AppController],
  providers: [AppService,
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({ whitelist: true })
    }],
})

export class AppModule { }
