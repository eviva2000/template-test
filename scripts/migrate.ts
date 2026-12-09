// Usage: pnpm db:migrate   (migrates the database in DATABASE_URL)
import { runMigrations } from "../src/db/migrate.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env or export it.");
  process.exit(1);
}

await runMigrations(url);
console.log(`Migrations applied to ${new URL(url).pathname.slice(1)}`);
