import { getDb } from "@/db/client";
import { checkHealth } from "@/health";

// Never prerender: the response must reflect the database right now.
export const dynamic = "force-dynamic";

export function GET(): Promise<Response> {
  return checkHealth(getDb);
}
