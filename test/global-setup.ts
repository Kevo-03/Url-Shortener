import { DataSource } from 'typeorm';

// Runs once before all e2e suites: start from an empty schema and apply
// migrations here, so parallel workers never race on running them.
export default async function globalSetup() {
    process.env.NODE_ENV = 'test';
    const { databaseOptions } = await import('../src/config/database.config');
    if (!databaseOptions.url) {
        throw new Error('DATABASE_URL is not set for tests. Add it to .env.test and run `pnpm test:db:up`.');
    }
    const ds = new DataSource({ ...databaseOptions, migrationsRun: false });
    await ds.initialize();
    await ds.query('DROP SCHEMA public CASCADE');
    await ds.query('CREATE SCHEMA public');
    await ds.runMigrations();
    await ds.destroy();
}
