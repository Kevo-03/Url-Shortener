import { Module } from '@nestjs/common';
import { RateLimitStore } from './rate-limit.store';
import { MissLimiter } from './miss-limiter.service';

@Module({
    providers: [RateLimitStore, MissLimiter],
    exports: [RateLimitStore, MissLimiter],
})
export class RateLimitModule { }
