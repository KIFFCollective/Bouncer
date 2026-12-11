// The usage ledger: check, reserve, commit, release, record and gauge (SPEC 18).
//
// Every write is one `batch()`, so one transaction. Repeat safety comes from a row that
// only the first call can create or change; the other statements in the batch depend on it.
//
// Least privilege: a caller reads and writes only its own app's meters. Idempotency keys
// belong to one client and one meter.

import { ErrorCode, type UsageDecision } from "@kiffcollective/bouncer-core";
import type { SqlDb, SqlStatement } from "../db.ts";
import type { Catalog } from "../plans.ts";
import { decide, getBalance, getSubject, meterKind, planGrant, syncBalance } from "./balances.ts";
import { ownsMeter } from "./clients.ts";

/** A registered machine client: its OAuth client id and the app it belongs to. */
export interface Writer {
  readonly clientId: string;
  readonly app: string;
}

/**
 * A commit may exceed its reservation by one part in this many (10%). A share rather than
 * a fixed slack, so many small reservations cannot add up to a large debt.
 */
export const OVERSHOOT_DIVISOR = 10;

/** How far ahead of this server's clock a gauge measurement may claim to be. */
export const MAX_SKEW_MS = 5 * 60 * 1000;

export interface UsageContext {
  readonly db: SqlDb;
  readonly catalog: Catalog;
  readonly now: number;
}

/** A request that cannot be carried out. `code` goes to the caller as `{ error }`. */
export class UsageError extends Error {
  override name = "UsageError";
  readonly status: 400 | 403 | 404 | 409;
  readonly code: string;

  constructor(status: 400 | 403 | 404 | 409, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function requireOwn(writer: Writer, meter: string): void {
  if (!ownsMeter(writer.app, meter)) throw new UsageError(403, "meter_not_allowed");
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
  writer: Writer,
  input: { orgId: string; meter: string; amount: number },
): Promise<UsageDecision> {
  requireOwn(writer, input.meter);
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
  writer: Writer,
  input: ReserveInput,
): Promise<ReserveResult> {
  requireOwn(writer, input.meter);
  const { db, now } = context;
  const appId = writer.clientId;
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
             AND NOT EXISTS (SELECT 1 FROM ledger
               WHERE app_id = ? AND meter = ? AND idempotency_key = ?)`,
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
          input.meter,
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
      `SELECT ${RESERVATION_COLUMNS} FROM reservation
       WHERE app_id = ? AND meter = ? AND idempotency_key = ?`,
    )
    .bind(appId, input.meter, input.idempotencyKey)
    .first<ReservationRow>();

  if (row === null) {
    // The key may belong to a recorded event or a gauge level instead.
    if ((await keyRow(context, appId, input.meter, input.idempotencyKey)) !== null) {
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

  if (row.orgId !== input.orgId || row.amount !== input.amount) {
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

interface KeyRow {
  readonly id: string;
  readonly entry: string;
  readonly orgId: string;
  readonly value: number;
}

/** The ledger row that holds a key, to tell a first write, a repeat and a clash apart. */
async function keyRow(
  context: UsageContext,
  clientId: string,
  meter: string,
  key: string,
): Promise<KeyRow | null> {
  return context.db
    .prepare(
      `SELECT id, entry, org_id AS orgId, value FROM ledger
       WHERE app_id = ? AND meter = ? AND idempotency_key = ?`,
    )
    .bind(clientId, meter, key)
    .first<KeyRow>();
}

/** A client sees only its own reservations, on its own app's meters. */
async function ownReservation(
  context: UsageContext,
  writer: Writer,
  id: string,
): Promise<ReservationRow> {
  const row = await context.db
    .prepare(`SELECT ${RESERVATION_COLUMNS} FROM reservation WHERE id = ? AND app_id = ?`)
    .bind(id, writer.clientId)
    .first<ReservationRow>();
  if (row === null || !ownsMeter(writer.app, row.meter)) {
    throw new UsageError(404, "reservation_not_found");
  }
  return row;
}

const OPEN = `FROM reservation WHERE id = ? AND status IN ('held', 'expired')`;

/**
 * Records what the work used and returns the rest. A repeat returns the first result.
 *
 * The amount recorded is capped, so debt is bounded (SPEC 18):
 * - A held reservation: at most the reservation plus 10%.
 * - An expired one: also at most what is still available, because its hold was given back
 *   and may be in use again. It never creates debt. Without this, reserving and letting
 *   it expire over and over would stack up commits without limit.
 * `committed` says what was recorded. Capping rather than refusing means an app that
 * under-estimated is still charged.
 */
export async function commit(
  context: UsageContext,
  writer: Writer,
  id: string,
  actual: number,
): Promise<{ reservationId: string; committed: number }> {
  const { db, now } = context;
  const found = await ownReservation(context, writer, id);
  const { sync } = await prepareMeter(context, found.orgId, found.meter);
  const limit = `amount + amount / ${OVERSHOOT_DIVISOR}`;
  await db.batch([
    ...sync,
    // Fix the capped amount first; the statements after it read it from the row.
    db
      .prepare(
        `UPDATE reservation SET actual = MIN(?, ${limit}, COALESCE((
           SELECT MAX(0, grant_units + extra_units - used - reserved) FROM balance
           WHERE balance.org_id = reservation.org_id AND balance.meter = reservation.meter
             AND reservation.status = 'expired'), ${limit}))
         WHERE id = ? AND status IN ('held', 'expired')`,
      )
      .bind(actual, id),
    db
      .prepare(
        `UPDATE balance SET used = used + (SELECT actual ${OPEN}),
           reserved = reserved - (SELECT CASE WHEN status = 'held' THEN amount ELSE 0 END ${OPEN})
         WHERE org_id = ? AND meter = ? AND EXISTS (SELECT 1 ${OPEN})`,
      )
      .bind(id, id, found.orgId, found.meter, id),
    db
      .prepare(
        `INSERT INTO ledger (id, app_id, org_id, meter, entry, value, reservation_id, at,
           created_at)
         SELECT ?, app_id, org_id, meter, 'commit', actual, id, ?, ? ${OPEN}`,
      )
      .bind(crypto.randomUUID(), now, now, id),
    db
      .prepare(
        `INSERT INTO outbox (export_key, org_id, meter, value, at)
         SELECT app_id || ':' || meter || ':' || idempotency_key, org_id, meter, actual, ?
         ${OPEN} AND actual > 0`,
      )
      .bind(now, id),
    db
      .prepare(
        `UPDATE reservation SET status = 'committed'
         WHERE id = ? AND status IN ('held', 'expired')`,
      )
      .bind(id),
  ]);
  const row = await ownReservation(context, writer, id);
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
  writer: Writer,
  id: string,
): Promise<{ reservationId: string }> {
  const found = await ownReservation(context, writer, id);
  await context.db.batch(giveBack(context, found, "released"));
  const row = await ownReservation(context, writer, id);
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

/**
 * Records usage that has happened, on counters and metered meters. It is counted even
 * past a cap or without a plan. Credits are refused here: they are prepaid, so they go
 * through `reserve`, which checks the balance first and bounds what can be committed.
 */
export async function record(
  context: UsageContext,
  writer: Writer,
  events: readonly EventInput[],
): Promise<{ inserted: number; duplicates: number; rejected: { id: string; error: string }[] }> {
  const { db, now } = context;
  const appId = writer.clientId;
  let inserted = 0;
  let duplicates = 0;
  const rejected: { id: string; error: string }[] = [];

  for (const event of events) {
    const refusal = refuseEvent(context, writer, event.meter);
    if (refusal !== null) {
      rejected.push({ id: event.id, error: refusal });
      continue;
    }
    const { sync } = await prepareMeter(context, event.orgId, event.meter);
    const ledgerId = crypto.randomUUID();
    const at = event.at ?? now;
    const exportKey = `${appId}:${event.meter}:${event.id}`;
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
        .bind(exportKey, event.orgId, event.meter, event.value, at, ledgerId),
    ]);
    const row = await keyRow(context, appId, event.meter, event.id);
    if (row?.id === ledgerId) inserted++;
    else if (row?.entry === "record" && row.orgId === event.orgId && row.value === event.value) {
      duplicates++;
    } else rejected.push({ id: event.id, error: "idempotency_conflict" });
  }
  return { inserted, duplicates, rejected };
}

function refuseEvent(context: UsageContext, writer: Writer, meter: string): string | null {
  if (!ownsMeter(writer.app, meter)) return "meter_not_allowed";
  const kind = meterKind(context.catalog, meter);
  if (kind === null) return "unknown_meter";
  if (kind === "gauge") return "not_for_gauges";
  return kind === "credits" ? "not_for_credits" : null;
}

/**
 * Sets a gauge to a measured level. A level measured before the stored one is ignored. A
 * measurement time slightly ahead of this clock counts as now, and one further ahead is
 * refused, so no write can block the ones that follow.
 */
export async function setGauge(
  context: UsageContext,
  writer: Writer,
  input: { orgId: string; meter: string; value: number; asOf: number; idempotencyKey: string },
): Promise<{ applied: boolean; duplicate: boolean }> {
  requireOwn(writer, input.meter);
  const { db, now } = context;
  const appId = writer.clientId;
  if (input.asOf > now + MAX_SKEW_MS) throw new UsageError(400, "as_of_in_future");
  const asOf = Math.min(input.asOf, now);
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
        asOf,
        now,
      ),
    db
      .prepare(
        `UPDATE balance SET used = ?, gauge_as_of = ?
         WHERE org_id = ? AND meter = ? AND (gauge_as_of IS NULL OR gauge_as_of <= ?)
           AND EXISTS (SELECT 1 FROM ledger WHERE id = ?)`,
      )
      .bind(input.value, asOf, input.orgId, input.meter, asOf, ledgerId),
  ]);
  const row = await keyRow(context, appId, input.meter, input.idempotencyKey);
  const duplicate = row?.id !== ledgerId;
  const same = row?.entry === "gauge" && row.orgId === input.orgId && row.value === input.value;
  if (duplicate && !same) throw new UsageError(409, "idempotency_conflict");
  const level = await db
    .prepare(`SELECT gauge_as_of AS asOf FROM balance WHERE org_id = ? AND meter = ?`)
    .bind(input.orgId, input.meter)
    .first<{ asOf: number | null }>();
  return { applied: !duplicate && level?.asOf === asOf, duplicate };
}
