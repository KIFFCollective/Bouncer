// What the operator does by hand: assign a plan and correct a balance (SPEC 18, manual
// provider). Both write an audit row in the same transaction as the change.

import type { SqlDb } from "../db.ts";
import type { Catalog } from "../plans.ts";
import { getSubject, meterKind, planGrant, type SubjectStatus, syncBalance } from "./balances.ts";
import { UsageError } from "./usage.ts";

/** The app id on ledger rows the operator writes. No OAuth client has it. */
export const OPERATOR_APP_ID = "operator";

/** Only the listed auth user ids are operators. Nobody when the list is empty. */
export function isOperator(list: string | undefined, userId: string): boolean {
  return (list ?? "")
    .split(",")
    .map((id) => id.trim())
    .some((id) => id !== "" && id === userId);
}

interface Context {
  readonly db: SqlDb;
  readonly catalog: Catalog;
  readonly now: number;
}

export async function assignPlan(
  context: Context,
  actorUserId: string,
  input: { orgId: string; planId: string; status: SubjectStatus },
): Promise<void> {
  const { db, now } = context;
  if (!Object.hasOwn(context.catalog.plans, input.planId)) {
    throw new UsageError(400, "unknown_plan");
  }
  await db.batch([
    db
      .prepare(
        // The grace period starts when the organization first becomes past due, so saving
        // the form again does not restart it.
        `INSERT INTO subject (org_id, plan_id, status, past_due_since, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (org_id) DO UPDATE SET plan_id = excluded.plan_id, status = excluded.status,
           past_due_since = CASE WHEN excluded.status = 'past_due'
             THEN COALESCE(subject.past_due_since, excluded.past_due_since) ELSE NULL END,
           updated_at = excluded.updated_at`,
      )
      .bind(input.orgId, input.planId, input.status, input.status === "past_due" ? now : null, now),
    db
      .prepare(
        `INSERT INTO audit_event (created_at, action, actor_user_id, org_id, detail)
         VALUES (?, 'plan.assign', ?, ?, ?)`,
      )
      .bind(
        now,
        actorUserId,
        input.orgId,
        JSON.stringify({ planId: input.planId, status: input.status }),
      ),
  ]);
}

/**
 * Adds to (or, when negative, takes from) what an organization may use. `key` comes from
 * the form, so submitting it twice adjusts once.
 */
export async function adjustBalance(
  context: Context,
  actorUserId: string,
  input: { orgId: string; meter: string; amount: number; reason: string; key: string },
): Promise<void> {
  const { db, now } = context;
  const kind = meterKind(context.catalog, input.meter);
  if (kind === null) throw new UsageError(400, "unknown_meter");
  const subject = await getSubject(db, input.orgId);
  const grant = planGrant(context.catalog, subject, input.meter, now);
  const ledgerId = crypto.randomUUID();
  const mine = `EXISTS (SELECT 1 FROM ledger WHERE id = ?)`;
  await db.batch([
    ...syncBalance(db, input.orgId, input.meter, kind, grant, now),
    db
      .prepare(
        `INSERT OR IGNORE INTO ledger (id, app_id, idempotency_key, org_id, meter, entry, value,
           at, created_at, reason, actor_user_id)
         VALUES (?, ?, ?, ?, ?, 'adjustment', ?, ?, ?, ?, ?)`,
      )
      .bind(
        ledgerId,
        OPERATOR_APP_ID,
        input.key,
        input.orgId,
        input.meter,
        input.amount,
        now,
        now,
        input.reason,
        actorUserId,
      ),
    db
      .prepare(
        `UPDATE balance SET extra_units = extra_units + ?
         WHERE org_id = ? AND meter = ? AND ${mine}`,
      )
      .bind(input.amount, input.orgId, input.meter, ledgerId),
    db
      .prepare(
        `INSERT INTO audit_event (created_at, action, actor_user_id, org_id, detail)
         SELECT ?, 'balance.adjust', ?, ?, ? WHERE ${mine}`,
      )
      .bind(
        now,
        actorUserId,
        input.orgId,
        JSON.stringify({ meter: input.meter, amount: input.amount, reason: input.reason }),
        ledgerId,
      ),
  ]);
  // Submitting the same form twice is fine. A different change under a used key was not
  // made, so it must not look as if it was.
  const row = await db
    .prepare(
      `SELECT org_id AS orgId, value, reason FROM ledger
       WHERE app_id = ? AND meter = ? AND idempotency_key = ?`,
    )
    .bind(OPERATOR_APP_ID, input.meter, input.key)
    .first<{ orgId: string; value: number; reason: string }>();
  if (row?.orgId !== input.orgId || row.value !== input.amount || row.reason !== input.reason) {
    throw new UsageError(409, "form_already_used_reload_the_page");
  }
}

export interface AuditRow {
  readonly createdAt: number;
  readonly action: string;
  readonly actorUserId: string;
  readonly orgId: string | null;
  readonly detail: string;
}

export async function recentAudit(db: SqlDb, limit = 20): Promise<AuditRow[]> {
  const { results } = await db
    .prepare(
      `SELECT created_at AS createdAt, action, actor_user_id AS actorUserId, org_id AS orgId,
         detail FROM audit_event ORDER BY id DESC LIMIT ?`,
    )
    .bind(limit)
    .all<AuditRow>();
  return results;
}
