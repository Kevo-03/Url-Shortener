import { Global, Inject, Module, OnApplicationShutdown } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { ENV_VAR } from '../config/app.config';
import * as schema from './schema';
import { runMigrations } from './migrate';

export const PG_POOL = Symbol('PG_POOL');
export const DRIZZLE = Symbol('DRIZZLE');
export type Database = NodePgDatabase<typeof schema>;

/**
 * Postgres connection (source of truth). Injects the Drizzle client as `DRIZZLE`.
 * For providers that need TLS, add `?sslmode=require` (or stricter) to DATABASE_URL.
 */
@Global()
@Module({
    providers: [
        {
            provide: PG_POOL,
            useFactory: async () => {
                if (!ENV_VAR.DATABASE_URL) throw new Error('DATABASE_URL is not set');
                const pool = new Pool({ connectionString: ENV_VAR.DATABASE_URL });
                if (ENV_VAR.DATABASE_MIGRATE_ON_START) await runMigrations(pool);
                return pool;
            },
        },
        {
            provide: DRIZZLE,
            inject: [PG_POOL],
            useFactory: (pool: Pool): Database =>
                drizzle(pool, { schema, logger: ENV_VAR.DATABASE_LOGGING }),
        },
    ],
    exports: [DRIZZLE],
})
export class DatabaseModule implements OnApplicationShutdown {
    constructor(@Inject(PG_POOL) private readonly pool: Pool) { }

    async onApplicationShutdown() {
        await this.pool.end();
    }
}
