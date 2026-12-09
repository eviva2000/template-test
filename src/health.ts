import { sql } from "drizzle-orm";
import type { Db } from "./db/client";

/**
 * Runs a real query so a 200 means the database answered, not just that the
 * process is up. Any failure (no URL, refused connection, timeout) is a 503.
 */
export async function checkHealth(getDb: () => Db): Promise<Response> {
  try {
    const result = await getDb().execute<{ now: string }>(sql`select now()::text as now`);
    const row = result.rows[0];
    if (!row) throw new Error("health query returned no rows");
    return Response.json({ status: "ok", database: { ok: true, serverTime: row.now } });
  } catch (error) {
    console.error("health check failed:", error);
    return Response.json(
      { status: "error", database: { ok: false } },
      { status: 503 },
    );
  }
}
