// The usage ledger: check, reserve, commit, release, record and gauge (SPEC 18).
//
// Every write is one `batch()`, so one transaction. Repeat safety comes from a row that
// only the first call can create or change; the other statements in the batch depend on it.

import { ErrorCode, type UsageDecision } from "@kiffcollective/bouncer-core";
import type { SqlDb, SqlStatement } from "../db.ts";
import type { Catalog } from "../plans.ts";
import { decide, getBalance, getSubject, meterKind, planGrant, syncBalance } from "./balances.ts";

export interface UsageContext {
  readonly db: SqlDb;
  readonly catalog: Catalog;
  readonly now: number;
}

/** A request that cannot be carried out. `code` goes to the caller as `{ error }`. */
export class UsageError extends Error {
  override name = "UsageError";
  readonly status: 400 | 404 | 409;
  readonly code: string;

  constructor(status: 400 | 404 | 409, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function prepareMeter(context: UsageContext, orgId: string, meter: string) {
  const kind = meterKind(context.catalog, meter);
  if (kind === null) throw new UsageError(400, "unknown_meter");
  const subject = await getSubject(context.db, orgId);
  const grant = planGrant(context.catalog, subject, meter, context.now);
  const sync = syncBalance(context.db, orgId, meter, kind, grant, context.now);
  return { kind, grant, sync };
}

async function currentDecision(
  context: UsageContext,
  orgId: string,
  meter: string,
  grant: number | null | undefined,
  amount: number,
): Promise<UsageDecision> {
  const row = await getBalance(context.db, orgId, meter);
  // The sync statements ran first, so the row exists.
  if (row === null) throw new Error("balance row is missing");
  return decide(meter, row, grant, amount);
}

/** Says what `reserve` would answer. Uses no allowance. */
export async function check(
  context: UsageContext,
  input: { orgId: string; meter: string; amount: number },
): Promise<UsageDecision> {
  const { grant, sync } = await prepareMeter(context, input.orgId, input.meter);
  await context.db.batch(sync);
  return currentDecision(context, input.orgId, input.meter, grant, input.amount);
}

export interface ReserveInput {
  readonly orgId: string;
  readonly meter: string;
  readonly amount: number;
  readonly idempotencyKey: string;
  readonly ttlSeconds: number;
  readonly ref: string | null;
}

export type ReserveResult =
  | {
      readonly reserved: true;
      readonly reservationId: string;
      readonly expiresAt: string;
      readonly decision: UsageDecision;
    }
  | { readonly reserved: false; readonly error: string; readonly decision: UsageDecision };

interface ReservationRow {
  readonly id: string;
  readonly orgId: string;
  readonly meter: string;
  readonly amount: number;
  readonly actual: number | null;
  readonly status: "held" | "committed" | "released" | "expired";
  readonly expiresAt: number;
}

const RESERVATION_COLUMNS = `id, org_id AS orgId, meter, amount, actual, status,
  expires_at AS expiresAt`;

export async function reserve(
  context: UsageContext,
  appId: string,
  input: ReserveInput,
): Promise<ReserveResult> {
  const { db, now } = context;
  const { kind, grant, sync } = await prepareMeter(context, input.orgId, input.meter);
  const id = crypto.randomUUID();
  const statements: SqlStatement[] = [...sync];
  if (grant !== undefined) {
    statements.push(
      // The claim: made only if enough is left and the key is unused.
      db
        .prepare(
          `INSERT OR IGNORE INTO reservation (id, app_id, idempotency_key, org_id, meter, amount,
             status, expires_at, ref, created_at)
           SELECT ?, ?, ?, ?, ?, ?, 'held', ?, ?, ?
           WHERE EXISTS (SELECT 1 FROM balance WHERE org_id = ? AND meter = ?
               AND (grant_units IS NULL OR grant_units + extra_units - used - reserved >= ?))
             AND NOT EXISTS (SELECT 1 FROM ledger WHERE app_id = ? AND idempotency_key = ?)`,
        )
        .bind(
          id,
          appId,
          input.idempotencyKey,
          input.orgId,
          input.meter,
          input.amount,
          now + input.ttlSeconds * 1000,
          input.ref,
          now,
          input.orgId,
          input.meter,
          input.amount,
          appId,
          input.idempotencyKey,
        ),
      db
        .prepare(
          `UPDATE balance SET reserved = reserved + ? WHERE org_id = ? AND meter = ?
             AND EXISTS (SELECT 1 FROM reservation WHERE id = ?)`,
        )
        .bind(input.amount, input.orgId, input.meter, id),
      db
        .prepare(
          `INSERT INTO ledger (id, app_id, idempotency_key, org_id, meter, entry, value,
             reservation_id, at, created_at)
           SELECT ?, app_id, idempotency_key, org_id, meter, 'reserve', amount, id, ?, ?
           FROM reservation WHERE id = ?`,
        )
        .bind(crypto.randomUUID(), now, now, id),
    );
  }
  await db.batch(statements);

  const row = await db
    .prepare(
      `SELECT ${RESERVATION_COLUMNS} FROM reservation WHERE app_id = ? AND idempotency_key = ?`,
    )
    .bind(appId, input.idempotencyKey)
    .first<ReservationRow>();

  if (row === null) {
    // The key may belong to a recorded event or a gauge level instead.
    if (await keyUsed(context, appId, input.idempotencyKey)) {
      throw new UsageError(409, "idempotency_conflict");
    }
    // Nothing was stored, so a later call with the same key is looked at afresh.
    const decision = await currentDecision(context, input.orgId, input.meter, grant, input.amount);
    const fallback = kind === "credits" ? "insufficient_credits" : "quota_exceeded";
    const reason = decision.reason ?? fallback;
    return {
      reserved: false,
      error: kind === "credits" ? ErrorCode.InsufficientCredits : ErrorCode.QuotaExceeded,
      decision: { ...decision, allowed: false, reason },
    };
  }

  if (row.orgId !== input.orgId || row.meter !== input.meter || row.amount !== input.amount) {
    throw new UsageError(409, "idempotency_conflict");
  }
  // A repeat of a finished reservation holds nothing, so it must not read as a yes.
  if (row.status !== "held") throw new UsageError(409, "reservation_closed");
  const current = await currentDecision(context, input.orgId, input.meter, grant, 0);
  return {
    reserved: true,
    reservationId: row.id,
    expiresAt: new Date(row.expiresAt).toISOString(),
    decision: {
      allowed: true,
      meter: input.meter,
      remaining: current.remaining,
      resetsAt: current.resetsAt,
    },
  };
}

async function keyUsed(context: UsageContext, appId: string, key: string): Promise<boolean> {
  const row = await context.db
    .prepare(`SELECT 1 AS found FROM ledger WHERE app_id = ? AND idempotency_key = ?`)
    .bind(appId, key)
    .first();
  return row !== null;
}

/** An app sees only its own reservations. */
async function ownReservation(
  context: UsageContext,
  appId: string,
  id: string,
): Promise<ReservationRow> {
  const row = await context.db
    .prepare(`SELECT ${RESERVATION_COLUMNS} FROM reservation WHERE id = ? AND app_id = ?`)
    .bind(id, appId)
    .first<ReservationRow>();
  if (row === null) throw new UsageError(404, "reservation_not_found");
  return row;
}

const OPEN = `FROM reservation WHERE id = ? AND status IN ('held', 'expired')`;

/**
 * Records what the work really used and returns the rest. Two cases are recorded rather
 * than refused, because the work is already done: `actual` above the reservation, and a
 * commit after the reservation expired. Either can leave a small overdraft, which blocks
 * the next reservation (a flagged tradeoff, SPEC 18: strictness would mean free work).
 * A repeat returns the first result.
 */
export async function commit(
  context: UsageContext,
  appId: string,
  id: string,
  actual: number,
): Promise<{ reservationId: string; committed: number }> {
  const { db, now } = context;
  const found = await ownReservation(context, appId, id);
  const { sync } = await prepareMeter(context, found.orgId, found.meter);
  await db.batch([
    ...sync,
    // These read the status from before the change, so they come before it.
    db
      .prepare(
        `UPDATE balance SET used = used + ?,
           reserved = reserved - (SELECT CASE WHEN status = 'held' THEN amount ELSE 0 END ${OPEN})
         WHERE org_id = ? AND meter = ? AND EXISTS (SELECT 1 ${OPEN})`,
      )
      .bind(actual, id, found.orgId, found.meter, id),
    db
      .prepare(
        `INSERT INTO ledger (id, app_id, org_id, meter, entry, value, reservation_id, at,
           created_at)
         SELECT ?, app_id, org_id, meter, 'commit', ?, id, ?, ? ${OPEN}`,
      )
      .bind(crypto.randomUUID(), actual, now, now, id),
    db
      .prepare(
        `INSERT INTO outbox (export_key, org_id, meter, value, at)
         SELECT app_id || ':' || idempotency_key, org_id, meter, ?, ? ${OPEN} AND ? > 0`,
      )
      .bind(actual, now, id, actual),
    db
      .prepare(
        `UPDATE reservation SET status = 'committed', actual = ?
         WHERE id = ? AND status IN ('held', 'expired')`,
      )
      .bind(actual, id),
  ]);
  const row = await ownReservation(context, appId, id);
  if (row.status !== "committed") throw new UsageError(409, "reservation_closed");
  return { reservationId: id, committed: row.actual ?? 0 };
}

/** The statements that give a held reservation back. They change nothing otherwise. */
function giveBack(
  context: UsageContext,
  held: { id: string; orgId: string; meter: string },
  status: "released" | "expired",
): SqlStatement[] {
  const { db, now } = context;
  const open = `FROM reservation WHERE id = ? AND status = 'held'`;
  return [
    db
      .prepare(
        `UPDATE balance SET reserved = reserved - (SELECT amount ${open})
         WHERE org_id = ? AND meter = ? AND EXISTS (SELECT 1 ${open})`,
      )
      .bind(held.id, held.orgId, held.meter, held.id),
    db
      .prepare(
        `INSERT INTO ledger (id, app_id, org_id, meter, entry, value, reservation_id, at,
           created_at)
         SELECT ?, app_id, org_id, meter, ?, amount, id, ?, ? ${open}`,
      )
      .bind(crypto.randomUUID(), status === "released" ? "release" : "expire", now, now, held.id),
    db
      .prepare(`UPDATE reservation SET status = ? WHERE id = ? AND status = 'held'`)
      .bind(status, held.id),
  ];
}

/** Returns everything. Releasing a released or expired reservation changes nothing. */
export async function release(
  context: UsageContext,
  appId: string,
  id: string,
): Promise<{ reservationId: string }> {
  const found = await ownReservation(context, appId, id);
  await context.db.batch(giveBack(context, found, "released"));
  const row = await ownReservation(context, appId, id);
  if (row.status === "committed") throw new UsageError(409, "reservation_closed");
  return { reservationId: id };
}

/** Releases reservations past their TTL, so a crashed consumer cannot hold balance. */
export async function sweepExpired(context: UsageContext, limit = 100): Promise<number> {
  const { results } = await context.db
    .prepare(
      `SELECT id, org_id AS orgId, meter FROM reservation
       WHERE status = 'held' AND expires_at <= ? ORDER BY expires_at LIMIT ?`,
    )
    .bind(context.now, limit)
    .all<{ id: string; orgId: string; meter: string }>();
  for (const held of results) await context.db.batch(giveBack(context, held, "expired"));
  return results.length;
}

export interface EventInput {
  readonly id: string;
  readonly orgId: string;
  readonly meter: string;
  readonly value: number;
  readonly at: number | null;
}

/** The ledger row that holds a key, to tell a first write from a repeat. */
async function ledgerIdFor(context: UsageContext, appId: string, key: string) {
  const row = await context.db
    .prepare(`SELECT id FROM ledger WHERE app_id = ? AND idempotency_key = ?`)
    .bind(appId, key)
    .first<{ id: string }>();
  return row?.id ?? null;
}

/**
 * Records usage that has happened. It is counted even past a cap or without a plan: a
 * limit is enforced by `reserve`, before the work, not here.
 */
export async function record(
  context: UsageContext,
  appId: string,
  events: readonly EventInput[],
): Promise<{ inserted: number; duplicates: number; rejected: { id: string; error: string }[] }> {
  const { db, now } = context;
  let inserted = 0;
  let duplicates = 0;
  const rejected: { id: string; error: string }[] = [];

  for (const event of events) {
    const kind = meterKind(context.catalog, event.meter);
    if (kind === null || kind === "gauge") {
      rejected.push({ id: event.id, error: kind === null ? "unknown_meter" : "not_for_gauges" });
      continue;
    }
    const { sync } = await prepareMeter(context, event.orgId, event.meter);
    const ledgerId = crypto.randomUUID();
    const at = event.at ?? now;
    const mine = `EXISTS (SELECT 1 FROM ledger WHERE id = ?)`;
    await db.batch([
      ...sync,
      db
        .prepare(
          `INSERT OR IGNORE INTO ledger (id, app_id, idempotency_key, org_id, meter, entry, value,
             at, created_at) VALUES (?, ?, ?, ?, ?, 'record', ?, ?, ?)`,
        )
        .bind(ledgerId, appId, event.id, event.orgId, event.meter, event.value, at, now),
      db
        .prepare(`UPDATE balance SET used = used + ? WHERE org_id = ? AND meter = ? AND ${mine}`)
        .bind(event.value, event.orgId, event.meter, ledgerId),
      db
        .prepare(
          `INSERT INTO outbox (export_key, org_id, meter, value, at)
           SELECT ?, ?, ?, ?, ? WHERE ${mine}`,
        )
        .bind(`${appId}:${event.id}`, event.orgId, event.meter, event.value, at, ledgerId),
    ]);
    if ((await ledgerIdFor(context, appId, event.id)) === ledgerId) inserted++;
    else duplicates++;
  }
  return { inserted, duplicates, rejected };
}

/** Sets a gauge to a measured level. A level measured before the stored one is ignored. */
export async function setGauge(
  context: UsageContext,
  appId: string,
  input: { orgId: string; meter: string; value: number; asOf: number; idempotencyKey: string },
): Promise<{ applied: boolean; duplicate: boolean }> {
  const { db, now } = context;
  const { kind, sync } = await prepareMeter(context, input.orgId, input.meter);
  if (kind !== "gauge") throw new UsageError(400, "not_a_gauge");
  const ledgerId = crypto.randomUUID();
  await db.batch([
    ...sync,
    db
      .prepare(
        `INSERT OR IGNORE INTO ledger (id, app_id, idempotency_key, org_id, meter, entry, value,
           at, created_at) VALUES (?, ?, ?, ?, ?, 'gauge', ?, ?, ?)`,
      )
      .bind(
        ledgerId,
        appId,
        input.idempotencyKey,
        input.orgId,
        input.meter,
        input.value,
        input.asOf,
        now,
      ),
    db
      .prepare(
        `UPDATE balance SET used = ?, gauge_as_of = ?
         WHERE org_id = ? AND meter = ? AND (gauge_as_of IS NULL OR gauge_as_of <= ?)
           AND EXISTS (SELECT 1 FROM ledger WHERE id = ?)`,
      )
      .bind(input.value, input.asOf, input.orgId, input.meter, input.asOf, ledgerId),
  ]);
  const duplicate = (await ledgerIdFor(context, appId, input.idempotencyKey)) !== ledgerId;
  const level = await db
    .prepare(`SELECT gauge_as_of AS asOf FROM balance WHERE org_id = ? AND meter = ?`)
    .bind(input.orgId, input.meter)
    .first<{ asOf: number | null }>();
  return { applied: !duplicate && level?.asOf === input.asOf, duplicate };
}
