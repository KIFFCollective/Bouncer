// Plans per organization and the balance rows behind every check (SPEC 18).

import type { MeterKind, UsageDecision } from "@kiffcollective/bouncer-core";
import type { SqlDb, SqlStatement } from "../db.ts";
import type { Catalog } from "../plans.ts";
import { ownsMeter } from "./clients.ts";

/** A past-due organization keeps access this long (D37). */
export const GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export type SubjectStatus = "active" | "past_due" | "canceled";

export interface Subject {
  readonly planId: string | null;
  readonly status: SubjectStatus;
  readonly pastDueSince: number | null;
}

export async function getSubject(db: SqlDb, orgId: string): Promise<Subject | null> {
  return db
    .prepare(
      `SELECT plan_id AS planId, status, past_due_since AS pastDueSince
       FROM subject WHERE org_id = ?`,
    )
    .bind(orgId)
    .first<Subject>();
}

/** The plan that grants access right now, or null. */
export function activePlan(catalog: Catalog, subject: Subject | null, now: number) {
  if (subject === null || subject.planId === null) return null;
  const inGrace =
    subject.status === "past_due" &&
    subject.pastDueSince !== null &&
    now - subject.pastDueSince < GRACE_MS;
  if (subject.status !== "active" && !inGrace) return null;
  return Object.hasOwn(catalog.plans, subject.planId)
    ? (catalog.plans[subject.planId] ?? null)
    : null;
}

export function meterKind(catalog: Catalog, meter: string): MeterKind | null {
  return Object.hasOwn(catalog.meters, meter) ? (catalog.meters[meter] ?? null) : null;
}

/** The start of the next calendar month, UTC. */
export function periodEnd(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/**
 * What the plan gives on a meter: a number, null for no cap, or undefined when the plan
 * does not include the meter (nothing is allowed).
 */
export function planGrant(
  catalog: Catalog,
  subject: Subject | null,
  meter: string,
  now: number,
): number | null | undefined {
  const plan = activePlan(catalog, subject, now);
  if (plan === null || !Object.hasOwn(plan.allowances, meter)) return undefined;
  const grant = plan.allowances[meter];
  // No cap makes sense only for usage billed later.
  if (grant === null && catalog.meters[meter] !== "metered") return undefined;
  return grant;
}

/**
 * Statements that create the balance row, start a new period when the old one is over and
 * copy the plan's grant onto it. Run them in the same batch as, and before, any write that
 * reads the balance. They are safe to run any number of times.
 *
 * At a new period: unused grant does not carry over. Credits keep their adjustments, less
 * whatever was spent beyond the grant (so an overdraft stays owed). Other kinds start
 * clean. Gauges have no period.
 */
export function syncBalance(
  db: SqlDb,
  orgId: string,
  meter: string,
  kind: MeterKind,
  grant: number | null | undefined,
  now: number,
): SqlStatement[] {
  const units = grant === undefined ? 0 : grant;
  const end = kind === "gauge" ? null : periodEnd(now);
  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO balance (org_id, meter, kind, grant_units, peak_units, period_end)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(orgId, meter, kind, units, units ?? 0, end),
    db
      .prepare(
        `UPDATE balance SET
           extra_units = CASE WHEN kind = 'credits'
             THEN extra_units - MAX(0, used - peak_units) ELSE 0 END,
           used = 0, peak_units = ?, period_end = ?
         WHERE org_id = ? AND meter = ? AND period_end <= ?`,
      )
      .bind(units ?? 0, end, orgId, meter, now),
    db
      .prepare(
        `UPDATE balance SET kind = ?, grant_units = ?, peak_units = MAX(peak_units, ?),
           period_end = CASE WHEN ? = 'gauge' THEN NULL ELSE COALESCE(period_end, ?) END
         WHERE org_id = ? AND meter = ?`,
      )
      .bind(kind, units, units ?? 0, kind, end, orgId, meter),
  ];
}

export interface BalanceRow {
  readonly meter: string;
  readonly kind: MeterKind;
  readonly grantUnits: number | null;
  readonly extraUnits: number;
  readonly used: number;
  readonly reserved: number;
  readonly periodEnd: number | null;
}

export async function getBalance(
  db: SqlDb,
  orgId: string,
  meter: string,
): Promise<BalanceRow | null> {
  return db
    .prepare(
      `SELECT meter, kind, grant_units AS grantUnits, extra_units AS extraUnits, used, reserved,
         period_end AS periodEnd FROM balance WHERE org_id = ? AND meter = ?`,
    )
    .bind(orgId, meter)
    .first<BalanceRow>();
}

export function remaining(row: BalanceRow): number | null {
  if (row.grantUnits === null) return null;
  return Math.max(0, row.grantUnits + row.extraUnits - row.used - row.reserved);
}

function resetsAt(row: BalanceRow): string | null {
  return row.periodEnd === null ? null : new Date(row.periodEnd).toISOString();
}

/** The answer to "may this organization use `amount` more?", from a synced balance. */
export function decide(
  meter: string,
  row: BalanceRow,
  grant: number | null | undefined,
  amount: number,
): UsageDecision {
  const left = grant === undefined ? 0 : remaining(row);
  const allowed = grant !== undefined && (left === null || left >= amount);
  const base = { allowed, meter, remaining: left, resetsAt: resetsAt(row) };
  if (allowed) return base;
  if (grant === undefined) return { ...base, reason: "no_plan" };
  return { ...base, reason: row.kind === "credits" ? "insufficient_credits" : "quota_exceeded" };
}

export interface Allowance {
  readonly meter: string;
  readonly kind: MeterKind;
  readonly granted: number | null;
  readonly adjustments: number;
  readonly used: number;
  readonly reserved: number;
  readonly remaining: number | null;
  readonly resetsAt: string | null;
}

export interface Allowances {
  readonly orgId: string;
  readonly planId: string | null;
  readonly status: SubjectStatus | null;
  readonly allowances: readonly Allowance[];
}

/**
 * Every meter the organization's plan includes, or that it has a balance on. With `app`,
 * only that app's meters, and the plan and status only if there is such a meter.
 */
export async function getAllowances(
  db: SqlDb,
  catalog: Catalog,
  orgId: string,
  now: number,
  app: string | null = null,
): Promise<Allowances> {
  const subject = await getSubject(db, orgId);
  const plan = activePlan(catalog, subject, now);
  const { results } = await db
    .prepare(`SELECT meter FROM balance WHERE org_id = ?`)
    .bind(orgId)
    .all<{ meter: string }>();
  const meters = new Set([...Object.keys(plan?.allowances ?? {}), ...results.map((r) => r.meter)]);

  const allowances: Allowance[] = [];
  for (const meter of [...meters].sort()) {
    const kind = meterKind(catalog, meter);
    if (kind === null || (app !== null && !ownsMeter(app, meter))) continue;
    const grant = planGrant(catalog, subject, meter, now);
    await db.batch(syncBalance(db, orgId, meter, kind, grant, now));
    const row = await getBalance(db, orgId, meter);
    if (row === null) continue;
    allowances.push({
      meter,
      kind,
      granted: row.grantUnits,
      adjustments: row.extraUnits,
      used: row.used,
      reserved: row.reserved,
      remaining: grant === undefined ? 0 : remaining(row),
      resetsAt: resetsAt(row),
    });
  }
  const hidden = app !== null && allowances.length === 0;
  return {
    orgId,
    planId: hidden ? null : (subject?.planId ?? null),
    status: hidden ? null : (subject?.status ?? null),
    allowances,
  };
}
