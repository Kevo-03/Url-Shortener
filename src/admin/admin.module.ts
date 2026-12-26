import { Module } from '@nestjs/common';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { AdminApiController } from './admin-api.controller';
import { AdminPageController } from './admin-page.controller';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminStatsService } from './admin-stats.service';
import { AdminLinksService } from './admin-links.service';
import { UrlsModule } from '../url-shortener/url-shortener.module';

@Module({
    imports: [RateLimitModule, UrlsModule],
    controllers: [AdminApiController, AdminPageController],
    providers: [AdminStatsService, AdminLinksService, AdminAuthGuard],
})
export class AdminModule { }
