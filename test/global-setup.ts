import { Pool } from 'pg';

// Runs once before all e2e suites: start from an empty database and apply
// migrations here, so each suite boots against a ready schema.
export default async function globalSetup() {
    process.env.NODE_ENV = 'test';
    const { ENV_VAR } = await import('../src/config/app.config');
    const { runMigrations } = await import('../src/database/migrate');
    if (!ENV_VAR.DATABASE_URL) {
        throw new Error('DATABASE_URL is not set for tests. Add it to .env.test and run `pnpm test:db:up`.');
    }
    const pool = new Pool({ connectionString: ENV_VAR.DATABASE_URL });
    try {
        await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
        await pool.query('DROP SCHEMA IF EXISTS drizzle CASCADE'); // drizzle's migrations journal
        await pool.query('CREATE SCHEMA public');
        await runMigrations(pool);
    } finally {
        await pool.end();
    }
}
