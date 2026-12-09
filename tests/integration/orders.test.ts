import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "@/db/client";
import { orders } from "@/db/schema";
import { runMigrations } from "@/db/migrate";
import { orderTotalCents } from "@/domain/order-total";
import { checkHealth } from "@/health";
import { testDatabaseUrl } from "./test-database";

const { db, pool } = createDb(testDatabaseUrl());

afterAll(async () => {
  await pool.end();
});

describe("orders table (test database)", () => {
  it("writes a row and reads it back", async () => {
    const totalCents = orderTotalCents([
      { unitPriceCents: 1250, quantity: 2 },
      { unitPriceCents: 399, quantity: 1 },
    ]);

    const [inserted] = await db.insert(orders).values({ totalCents }).returning();
    expect(inserted).toBeDefined();

    try {
      const rows = await db.select().from(orders).where(eq(orders.id, inserted!.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.totalCents).toBe(2899);
      expect(rows[0]!.createdAt).toBeInstanceOf(Date);
    } finally {
      await db.delete(orders).where(eq(orders.id, inserted!.id));
    }
  });
});

describe("migrations", () => {
  it("are a no-op when run again", async () => {
    // global-setup already applied them once.
    const count = async () =>
      (await pool.query("select count(*)::int as n from drizzle.__drizzle_migrations")).rows[0].n;
    const before = await count();
    await runMigrations(testDatabaseUrl());
    expect(await count()).toBe(before);
  });
});

describe("checkHealth", () => {
  it("returns 200 after querying the database", async () => {
    const res = await checkHealth(() => db);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.database.ok).toBe(true);
    expect(typeof body.database.serverTime).toBe("string");
  });

  it("returns 503 when the database is unreachable", async () => {
    const down = createDb("postgres://app:app@127.0.0.1:1/harness_template_test");
    try {
      const res = await checkHealth(() => down.db);
      expect(res.status).toBe(503);
    } finally {
      await down.pool.end();
    }
  });
});
