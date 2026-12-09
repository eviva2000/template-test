import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(connectionString: string): { db: Db; pool: Pool } {
  // Fail fast when the database is down instead of hanging a request.
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 3000 });
  return { db: drizzle(pool, { schema }), pool };
}

let cached: Db | undefined;

/** App database from DATABASE_URL. Created on first use, so `next build` needs no database. */
export function getDb(): Db {
  if (!cached) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    cached = createDb(url).db;
  }
  return cached;
}
