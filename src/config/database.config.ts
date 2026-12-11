import { PostgresDataSourceOptions } from 'typeorm/driver/postgres/PostgresDataSourceOptions';
import { ENV_VAR } from './app.config';
import { UrlEntity } from '../url-shortener/entities/url.entity';
import { CreateUrls1765411200000 } from '../database/migrations/1765411200000-CreateUrls';

/**
 * Shared by the Nest app (TypeOrmModule) and the TypeORM CLI (src/database/data-source.ts).
 * Schema changes go through migrations only; `synchronize` stays off.
 * For providers that need TLS, add `?sslmode=require` (or stricter) to DATABASE_URL.
 */
export const databaseOptions: PostgresDataSourceOptions = {
    type: 'postgres',
    url: ENV_VAR.DATABASE_URL,
    entities: [UrlEntity],
    migrations: [CreateUrls1765411200000],
    migrationsRun: true,
    synchronize: false,
    logging: ENV_VAR.DATABASE_LOGGING,
};
