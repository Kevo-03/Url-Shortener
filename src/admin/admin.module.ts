import { Module } from '@nestjs/common';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { AdminApiController } from './admin-api.controller';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminStatsService } from './admin-stats.service';

@Module({
    imports: [RateLimitModule],
    controllers: [AdminApiController],
    providers: [AdminStatsService, AdminAuthGuard],
})
export class AdminModule { }
