import { createHmac } from 'crypto';
import { isbot } from 'isbot';
import { UAParser } from 'ua-parser-js';

export interface ParsedUserAgent {
    browser: string | null;
    os: string | null;
    device: string | null;
    isBot: boolean;
}

const cap = (value: string | undefined, max: number) => (value ? value.slice(0, max) : null);

export function parseUserAgent(userAgent: string | undefined): ParsedUserAgent {
    // Real browsers always send a User-Agent; an empty one is a script.
    if (!userAgent) return { browser: null, os: null, device: null, isBot: true };

    const { browser, os, device } = new UAParser(userAgent).getResult();
    const bot = isbot(userAgent);
    return {
        browser: cap(browser.name, 64),
        os: cap(os.name, 64),
        // ua-parser only reports a device type for mobile/tablet/etc.; a detected
        // browser without one is a desktop.
        device: cap(device.type ?? (browser.name && !bot ? 'desktop' : undefined), 32),
        isBot: bot,
    };
}

/** `https://www.t.co/abc?x=1` → `t.co`; anything unparsable → null. */
export function referrerHost(referer: string | undefined): string | null {
    if (!referer) return null;
    try {
        const host = new URL(referer).hostname.toLowerCase().replace(/^www\./, '');
        return host ? host.slice(0, 255) : null;
    } catch {
        return null;
    }
}

/**
 * Same visitor + same UTC day → same hash; different day → different hash.
 * Keyed with a secret so the IP can't be recovered by hashing candidate IPs.
 */
export function visitorHash(secret: string, clickedAt: Date, ip: string, userAgent: string | undefined): string {
    const day = clickedAt.toISOString().slice(0, 10);
    return createHmac('sha256', secret)
        .update(`${day}|${ip}|${userAgent ?? ''}`)
        .digest('hex')
        .slice(0, 32);
}
