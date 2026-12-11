import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { UrlsRepository } from './repository/url-shortener.repository';
import { ENV_VAR } from '../config/app.config';

const BATCH_SIZE = 1000;

/**
 * Expired rows are already invisible to reads; this just reclaims space and
 * frees their codes. Runs every CLEANUP_INTERVAL_MS (0 disables it).
 */
@Injectable()
export class UrlCleanupService implements OnApplicationBootstrap, OnApplicationShutdown {
    private readonly logger = new Logger(UrlCleanupService.name);
    private timer?: NodeJS.Timeout;
    private running = false;

    constructor(private readonly repo: UrlsRepository) { }

    onApplicationBootstrap() {
        if (ENV_VAR.CLEANUP_INTERVAL_MS <= 0) return;
        this.timer = setInterval(() => void this.purgeExpired(), ENV_VAR.CLEANUP_INTERVAL_MS);
        this.timer.unref();
    }

    onApplicationShutdown() {
        if (this.timer) clearInterval(this.timer);
    }

    async purgeExpired(): Promise<number> {
        if (this.running) return 0;
        this.running = true;
        let total = 0;
        try {
            let deleted: number;
            do {
                deleted = await this.repo.deleteExpired(new Date(), BATCH_SIZE);
                total += deleted;
            } while (deleted === BATCH_SIZE);
            if (total > 0) this.logger.log(`Purged ${total} expired short URLs`);
        } catch (err) {
            this.logger.error(`Expired URL cleanup failed: ${(err as Error)?.message ?? err}`);
        } finally {
            this.running = false;
        }
        return total;
    }
}
