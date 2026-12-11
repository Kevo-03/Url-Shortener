import { Controller, Get, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { AdminAuthGuard } from './admin-auth.guard';

/**
 * Strict CSP: only this app's own scripts/styles, no inline code, no external
 * hosts, no framing. Chart.js is served from node_modules for that reason.
 */
const CSP = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
].join('; ');

interface Asset {
    body: string;
    type: string;
}

function load(file: string, type: string): Asset {
    return { body: fs.readFileSync(file, 'utf-8'), type };
}

/** The admin page: static HTML/CSS/JS that talks to /admin/api. Behind Basic auth. */
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminPageController {
    private readonly page: Asset;
    private readonly assets: Record<string, Asset>;

    constructor() {
        const dir = path.join(process.cwd(), 'templates', 'admin');
        // chart.js' package exports block deep imports, so locate dist/ via its main entry.
        const chartDir = path.dirname(require.resolve('chart.js'));
        this.page = load(path.join(dir, 'index.html'), 'text/html; charset=utf-8');
        this.assets = {
            'admin.js': load(path.join(dir, 'admin.js'), 'text/javascript; charset=utf-8'),
            'admin.css': load(path.join(dir, 'admin.css'), 'text/css; charset=utf-8'),
            'chart.umd.min.js': load(path.join(chartDir, 'chart.umd.min.js'), 'text/javascript; charset=utf-8'),
        };
    }

    @Get()
    index(@Res() res: Response) {
        this.send(res, this.page);
    }

    @Get('assets/admin.js')
    script(@Res() res: Response) {
        this.send(res, this.assets['admin.js']);
    }

    @Get('assets/admin.css')
    style(@Res() res: Response) {
        this.send(res, this.assets['admin.css']);
    }

    @Get('assets/chart.umd.min.js')
    chart(@Res() res: Response) {
        this.send(res, this.assets['chart.umd.min.js']);
    }

    private send(res: Response, asset: Asset) {
        res.set({
            'Content-Type': asset.type,
            'Content-Security-Policy': CSP,
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer',
            'Cache-Control': 'no-store',
        });
        res.send(asset.body);
    }
}
