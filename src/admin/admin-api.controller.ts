import { Controller, Get, NotFoundException, Param, Query, UseGuards } from '@nestjs/common';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminStatsService, LINK_SORTS, LINK_STATUSES } from './admin-stats.service';
import { parseBool, parseEnum, parseIntInRange, parseRange } from './admin-query';

/**
 * JSON API behind the admin page. All routes need Basic auth.
 * Common query params: from/to (YYYY-MM-DD, UTC, inclusive; default last 30
 * days) and bots (default false: bot clicks are excluded from the stats).
 */
@Controller('admin/api')
@UseGuards(AdminAuthGuard)
export class AdminApiController {
    constructor(private readonly stats: AdminStatsService) { }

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
}
