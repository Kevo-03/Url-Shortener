import { defineConfig } from 'drizzle-kit';
import { ENV_VAR } from './src/config/app.config';

// Used by drizzle-kit: `pnpm db:generate` after editing src/database/schema.ts.
export default defineConfig({
    dialect: 'postgresql',
    schema: './src/database/schema.ts',
    out: './drizzle',
    dbCredentials: { url: ENV_VAR.DATABASE_URL ?? '' },
});
