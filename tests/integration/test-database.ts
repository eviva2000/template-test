/**
 * Returns TEST_DATABASE_URL after checking it cannot be the dev database.
 * Tests must never write to the database in DATABASE_URL (AC-3.2).
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("TEST_DATABASE_URL is not set. See .env.example.");
  }
  const testDb = new URL(url);
  const testName = testDb.pathname.slice(1);
  if (!testName.endsWith("_test")) {
    throw new Error(`Refusing to run: test database name "${testName}" must end in "_test".`);
  }
  const devUrl = process.env.DATABASE_URL;
  if (devUrl) {
    const dev = new URL(devUrl);
    if (dev.host === testDb.host && dev.pathname === testDb.pathname) {
      throw new Error("Refusing to run: TEST_DATABASE_URL points at the same database as DATABASE_URL.");
    }
  }
  return url;
}
