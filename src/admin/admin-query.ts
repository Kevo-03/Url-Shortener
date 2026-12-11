import { BadRequestException } from '@nestjs/common';

/** A date range in whole UTC days, `from` and `to` inclusive. */
export interface DayRange {
    fromDay: string;          // 'YYYY-MM-DD'
    toDay: string;            // 'YYYY-MM-DD'
    start: Date;              // fromDay 00:00 UTC
    endExclusive: Date;       // the day after toDay, 00:00 UTC
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 3 * 366;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const toDay = (d: Date) => d.toISOString().slice(0, 10);

function parseDay(value: string, name: string): Date {
    const d = new Date(`${value}T00:00:00Z`);
    if (!DAY_PATTERN.test(value) || Number.isNaN(d.getTime()) || toDay(d) !== value) {
        throw new BadRequestException(`${name} must be a date like 2026-12-31`);
    }
    return d;
}

/** Defaults to the last 30 days, today included. */
export function parseRange(from?: string, to?: string, now = new Date()): DayRange {
    const end = to ? parseDay(to, 'to') : parseDay(toDay(now), 'to');
    const start = from ? parseDay(from, 'from') : new Date(end.getTime() - 29 * DAY_MS);
    if (start > end) throw new BadRequestException('from must not be after to');
    if ((end.getTime() - start.getTime()) / DAY_MS + 1 > MAX_RANGE_DAYS) {
        throw new BadRequestException(`range must be at most ${MAX_RANGE_DAYS} days`);
    }
    return { fromDay: toDay(start), toDay: toDay(end), start, endExclusive: new Date(end.getTime() + DAY_MS) };
}

/** Every day in the range, for zero-filling charts. */
export function daysOf(range: DayRange): string[] {
    const days: string[] = [];
    for (let t = range.start.getTime(); t < range.endExclusive.getTime(); t += DAY_MS) days.push(toDay(new Date(t)));
    return days;
}

export function parseBool(value: string | undefined, name: string, fallback: boolean): boolean {
    if (value === undefined || value === '') return fallback;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    throw new BadRequestException(`${name} must be true or false`);
}

export function parseIntInRange(value: string | undefined, name: string, fallback: number, min: number, max: number): number {
    if (value === undefined || value === '') return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) {
        throw new BadRequestException(`${name} must be an integer between ${min} and ${max}`);
    }
    return n;
}

export function parseEnum<T extends string>(value: string | undefined, name: string, allowed: readonly T[], fallback: T): T {
    if (value === undefined || value === '') return fallback;
    if (!(allowed as readonly string[]).includes(value)) {
        throw new BadRequestException(`${name} must be one of: ${allowed.join(', ')}`);
    }
    return value as T;
}
