import { Request } from 'express';
import { DEFAULT_IPV6_SUBNET_PREFIX, normalizeIp } from '@nestjs/throttler';

/**
 * Identifies the client the same way the global ThrottlerGuard does: by IP, with
 * IPv6 grouped per /64 so rotating addresses within one block doesn't help.
 * `req.ip` is only the real client IP when TRUST_PROXY matches the deployment.
 */
export function clientId(req: Request): string {
    return normalizeIp(req.ip ?? req.socket.remoteAddress ?? 'unknown', DEFAULT_IPV6_SUBNET_PREFIX);
}
