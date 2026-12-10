// What a request or a cron needs: the database, the catalog, the provider and the time.

import { env } from "cloudflare:workers";
import type { SqlDb } from "./db.ts";
import { catalog } from "./plans.ts";
import { manualProvider } from "./providers/manual.ts";
import type { BillingProvider } from "./providers/types.ts";

/** The one provider in use. A real one is a later operator decision (D30). */
export const provider: BillingProvider = manualProvider;

export function database(): SqlDb {
  return (env as unknown as { DB: SqlDb }).DB;
}

export function usageContext() {
  return { db: database(), catalog, now: Date.now() };
}
