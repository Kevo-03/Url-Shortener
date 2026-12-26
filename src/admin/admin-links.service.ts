import { Injectable, Logger } from '@nestjs/common';
import { UrlsRepository } from '../url-shortener/repository/url-shortener.repository';
import { UrlCacheService } from '../url-shortener/cache/url-cache.service';

@Injectable()
export class AdminLinksService {
    private readonly logger = new Logger(AdminLinksService.name);

    constructor(private readonly repo: UrlsRepository, private readonly cache: UrlCacheService) { }

    /**
     * Takes a link down (or brings it back) and drops its cache entry, so the
     * change applies to the very next request. Returns null for unknown codes.
     *
     * `cacheInvalidated: false` means Redis was unreachable: if Redis still
     * holds the old entry, a disabled link could keep redirecting until that
     * entry expires (at most CACHE_TTL).
     */
    async setDisabled(code: string, disabled: boolean) {
        const found = await this.repo.setDisabled(code, disabled, new Date());
        if (!found) return null;
        const cacheInvalidated = await this.cache.delete(code);
        if (!cacheInvalidated) this.logger.warn(`Link ${code} ${disabled ? 'disabled' : 'enabled'}, but its cache entry could not be cleared`);
        return { code, disabled, cacheInvalidated };
    }
}
