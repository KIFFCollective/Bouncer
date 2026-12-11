// The billing server's tables (SPEC 18). Times are epoch milliseconds, so SQL can compare
// them. Amounts are whole numbers in the meter's unit. Plans are not stored here: they are
// code (server/plans.ts).
import { sql } from "void/db";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "void/schema-d1";

/** One organization's plan (D32). */
export const subject = sqliteTable(
  "subject",
  {
    orgId: text("org_id").primaryKey(),
    planId: text("plan_id"),
    /** `active`, `past_due` or `canceled`. */
    status: text("status").notNull(),
    pastDueSince: integer("past_due_since"),
    /** The provider's customer id. Unused by the manual provider. */
    customerId: text("customer_id"),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [uniqueIndex("subject_customer_uidx").on(table.customerId)],
);

export const balance = sqliteTable(
  "balance",
  {
    orgId: text("org_id").notNull(),
    meter: text("meter").notNull(),
    kind: text("kind").notNull(),
    /** What the plan gives this period. Null means no cap. */
    grantUnits: integer("grant_units"),
    /** The largest grant seen this period, so a downgrade cannot turn past use into debt. */
    peakUnits: integer("peak_units").notNull().default(0),
    /** Operator adjustments. Credits keep them across periods; negative is a debt. */
    extraUnits: integer("extra_units").notNull().default(0),
    used: integer("used").notNull().default(0),
    reserved: integer("reserved").notNull().default(0),
    /** Null for gauges, which have no period. */
    periodEnd: integer("period_end"),
    /** When the stored absolute gauge level was measured. Older levels are ignored. */
    gaugeAsOf: integer("gauge_as_of"),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.meter] })],
);

export const reservation = sqliteTable(
  "reservation",
  {
    id: text("id").primaryKey(),
    /** The OAuth client id of the app that made it. Only that app may close it. */
    appId: text("app_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    orgId: text("org_id").notNull(),
    meter: text("meter").notNull(),
    amount: integer("amount").notNull(),
    actual: integer("actual"),
    /** `held`, `committed`, `released` or `expired`. */
    status: text("status").notNull(),
    expiresAt: integer("expires_at").notNull(),
    ref: text("ref"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("reservation_key_uidx").on(table.appId, table.meter, table.idempotencyKey),
    index("reservation_expiry_idx").on(table.status, table.expiresAt),
  ],
);

/**
 * Which app each machine client belongs to. A client may use only the meters that start
 * with its app's name. A client with no row may use nothing.
 */
export const appClient = sqliteTable("app_client", {
  clientId: text("client_id").primaryKey(),
  app: text("app").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Rows are only ever added. A correction is a new `adjustment` row with a reason. */
export const ledger = sqliteTable(
  "ledger",
  {
    id: text("id").primaryKey(),
    appId: text("app_id").notNull(),
    /** Null on rows whose repeat safety comes from the reservation's state. */
    idempotencyKey: text("idempotency_key"),
    orgId: text("org_id").notNull(),
    meter: text("meter").notNull(),
    /** `reserve`, `commit`, `release`, `expire`, `record`, `gauge` or `adjustment`. */
    entry: text("entry").notNull(),
    value: integer("value").notNull(),
    reservationId: text("reservation_id"),
    /** When it happened, as the app reported it. */
    at: integer("at").notNull(),
    createdAt: integer("created_at").notNull(),
    reason: text("reason"),
    actorUserId: text("actor_user_id"),
  },
  (table) => [
    uniqueIndex("ledger_key_uidx").on(table.appId, table.meter, table.idempotencyKey),
    index("ledger_org_idx").on(table.orgId, table.createdAt),
  ],
);

/** Usage waiting to be sent to the payment provider (D37). */
export const outbox = sqliteTable(
  "outbox",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** The same key goes to the provider, so it can drop repeats. */
    exportKey: text("export_key").notNull(),
    orgId: text("org_id").notNull(),
    meter: text("meter").notNull(),
    value: integer("value").notNull(),
    at: integer("at").notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: integer("next_attempt_at").notNull().default(0),
  },
  (table) => [index("outbox_due_idx").on(table.nextAttemptAt)],
);

/** Verified provider webhooks, keyed by the provider's event id. */
export const webhookInbox = sqliteTable(
  "webhook_inbox",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    customerId: text("customer_id").notNull(),
    receivedAt: integer("received_at").notNull(),
    processedAt: integer("processed_at"),
    attempts: integer("attempts").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.provider, table.eventId] })],
);

export const auditEvent = sqliteTable(
  "audit_event",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    createdAt: integer("created_at")
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    /** `plan.assign`, `balance.adjust`, `client.register` or `client.remove`. */
    action: text("action").notNull(),
    actorUserId: text("actor_user_id").notNull(),
    /** Null for changes that concern no organization, such as registering a client. */
    orgId: text("org_id"),
    /** JSON with the plan, meter, amount, client and reason. */
    detail: text("detail").notNull(),
  },
  (table) => [index("audit_event_org_idx").on(table.orgId)],
);
