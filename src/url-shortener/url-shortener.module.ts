import { Module } from '@nestjs/common';
import { UrlsService } from './url-shortener.service';
import { UrlsRepository } from './repository/url-shortener.repository';
import { UrlsControllerV1 } from './controller/v1/url-shortener.controller';
import { UrlCacheService } from './cache/url-cache.service';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { AnalyticsModule } from '../analytics/analytics.module';

@Module({
    imports: [RateLimitModule, AnalyticsModule],
    controllers: [UrlsControllerV1],
    providers: [UrlsService, UrlsRepository, UrlCacheService],
    exports: [UrlsRepository, UrlCacheService]
})
export class UrlsModule { }
