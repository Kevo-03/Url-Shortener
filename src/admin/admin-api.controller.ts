import { Controller, Get, HttpCode, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminStatsService, LINK_SORTS, LINK_STATUSES } from './admin-stats.service';
import { AdminLinksService } from './admin-links.service';
import { parseBool, parseEnum, parseIntInRange, parseRange } from './admin-query';

/**
 * JSON API behind the admin page. All routes need Basic auth.
 * Common query params: from/to (YYYY-MM-DD, UTC, inclusive; default last 30
 * days) and bots (default false: bot clicks are excluded from the stats).
 */
@Controller('admin/api')
@UseGuards(AdminAuthGuard)
export class AdminApiController {
    constructor(private readonly stats: AdminStatsService, private readonly linksService: AdminLinksService) { }

    @Get('overview')
    overview(@Query('from') from?: string, @Query('to') to?: string, @Query('bots') bots?: string) {
        return this.stats.overview(parseRange(from, to), parseBool(bots, 'bots', false));
    }

    @Get('links')
    links(
        @Query('q') q?: string,
        @Query('status') status?: string,
        @Query('sort') sort?: string,
        @Query('page') page?: string,
        @Query('pageSize') pageSize?: string,
        @Query('bots') bots?: string,
    ) {
        return this.stats.links({
            q,
            status: parseEnum(status, 'status', LINK_STATUSES, 'all'),
            sort: parseEnum(sort, 'sort', LINK_SORTS, 'created'),
            page: parseIntInRange(page, 'page', 1, 1, 100_000),
            pageSize: parseIntInRange(pageSize, 'pageSize', 25, 1, 100),
            includeBots: parseBool(bots, 'bots', false),
        });
    }

    @Get('links/:code')
    async link(
        @Param('code') code: string,
        @Query('from') from?: string,
        @Query('to') to?: string,
        @Query('bots') bots?: string,
    ) {
        const result = await this.stats.link(code, parseRange(from, to), parseBool(bots, 'bots', false));
        if (!result) throw new NotFoundException('No link with that code');
        return result;
    }

    /** Takes a link down: it stops redirecting immediately. Needs the CSRF header. */
    @Post('links/:code/disable')
    @HttpCode(200)
    disable(@Param('code') code: string) {
        return this.setDisabled(code, true);
    }

    /** Brings a disabled link back. Needs the CSRF header. */
    @Post('links/:code/enable')
    @HttpCode(200)
    enable(@Param('code') code: string) {
        return this.setDisabled(code, false);
    }

    private async setDisabled(code: string, disabled: boolean) {
        const result = await this.linksService.setDisabled(code, disabled);
        if (!result) throw new NotFoundException('No link with that code');
        return result;
    }
}
