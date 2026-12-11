import { DataSource } from 'typeorm';
import { databaseOptions } from '../config/database.config';

// Used by the TypeORM CLI, e.g. `pnpm migration:run`.
export default new DataSource({ ...databaseOptions, migrationsRun: false });
