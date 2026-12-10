// Moving data to and from the payment provider: the usage outbox and the webhook inbox.
// Neither is on the path of an "allowed or not" decision (D30, D37).

import type { SqlDb } from "../db.ts";
import type { BillingProvider, ProviderEvent } from "../providers/types.ts";

const MAX_DELAY_MS = 60 * 60 * 1000;

/** Sends waiting usage. What fails stays and is tried again later, with the same keys. */
export async function deliverOutbox(
  db: SqlDb,
  provider: BillingProvider,
  now: number,
  limit = 100,
): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT id, export_key AS exportKey, org_id AS orgId, meter, value, at, attempts
       FROM outbox WHERE next_attempt_at <= ? ORDER BY id LIMIT ?`,
    )
    .bind(now, limit)
    .all<{
      id: number;
      exportKey: string;
      orgId: string;
      meter: string;
      value: number;
      at: number;
      attempts: number;
    }>();
  if (results.length === 0) return 0;

  let accepted = new Set<string>();
  try {
    const answer = await provider.exportUsage(
      results.map((row) => ({
        id: row.exportKey,
        orgId: row.orgId,
        meter: row.meter,
        value: row.value,
        at: new Date(row.at).toISOString(),
      })),
    );
    accepted = new Set(answer.accepted);
  } catch {
    // The whole batch waits. The error is dropped: it may echo credentials.
  }
  await db.batch(
    results.map((row) =>
      accepted.has(row.exportKey)
        ? db.prepare(`DELETE FROM outbox WHERE id = ?`).bind(row.id)
        : db
            .prepare(`UPDATE outbox SET attempts = attempts + 1, next_attempt_at = ? WHERE id = ?`)
            .bind(now + Math.min(MAX_DELAY_MS, 60_000 * 2 ** Math.min(row.attempts, 10)), row.id),
    ),
  );
  return accepted.size;
}

/** Verifies and stores a webhook. A repeated event id is stored once. */
export async function receiveWebhook(
  db: SqlDb,
  provider: BillingProvider,
  request: Request,
  now: number,
): Promise<boolean> {
  let events: ProviderEvent[];
  try {
    events = await provider.parseWebhook(request);
  } catch {
    return false;
  }
  if (events.length > 0) {
    await db.batch(
      events.map((event) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO webhook_inbox (provider, event_id, type, customer_id,
               received_at) VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(provider.id, event.eventId, event.type, event.customerId, now),
      ),
    );
  }
  return true;
}

/**
 * Applies the provider's current state for each customer with a waiting webhook, so order
 * and repeats do not matter.
 */
export async function processInbox(
  db: SqlDb,
  provider: BillingProvider,
  now: number,
  limit = 20,
): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT event_id AS eventId, customer_id AS customerId FROM webhook_inbox
       WHERE provider = ? AND processed_at IS NULL ORDER BY attempts, received_at LIMIT ?`,
    )
    .bind(provider.id, limit)
    .all<{ eventId: string; customerId: string }>();

  let done = 0;
  for (const event of results) {
    const where = `WHERE provider = ? AND event_id = ?`;
    try {
      const state = await provider.fetchSubscription(event.customerId);
      const statements = [
        db
          .prepare(`UPDATE webhook_inbox SET processed_at = ? ${where}`)
          .bind(now, provider.id, event.eventId),
      ];
      if (state !== null) {
        statements.push(
          db
            .prepare(
              `UPDATE subject SET plan_id = ?, status = ?,
                 past_due_since = CASE WHEN ? = 'past_due' THEN COALESCE(past_due_since, ?) END,
                 updated_at = ? WHERE customer_id = ?`,
            )
            .bind(state.planId, state.status, state.status, now, now, event.customerId),
        );
      }
      await db.batch(statements);
      done++;
    } catch {
      await db
        .prepare(`UPDATE webhook_inbox SET attempts = attempts + 1 ${where}`)
        .bind(provider.id, event.eventId)
        .run();
    }
  }
  return done;
}
