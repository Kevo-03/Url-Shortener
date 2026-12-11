import { Module } from '@nestjs/common';
import { UrlsService } from './url-shortener.service';
import { UrlsRepository } from './repository/url-shortener.repository';
import { UrlsControllerV1 } from './controller/v1/url-shortener.controller';
import { UrlCacheService } from './cache/url-cache.service';
import { UrlCleanupService } from './url-cleanup.service';

@Module({
    controllers: [UrlsControllerV1],
    providers: [UrlsService, UrlsRepository, UrlCacheService, UrlCleanupService]
})
export class UrlsModule { }
