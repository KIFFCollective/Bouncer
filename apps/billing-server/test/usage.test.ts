import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { Catalog } from "../server/plans.ts";
import { getAllowances, GRACE_MS } from "../server/services/balances.ts";
import {
  appOfClient,
  ownsMeter,
  registerClient,
  removeClient,
} from "../server/services/clients.ts";
import { adjustBalance, assignPlan, isOperator } from "../server/services/operator.ts";
import {
  check,
  commit,
  MAX_SKEW_MS,
  record,
  release,
  reserve,
  setGauge,
  sweepExpired,
  type UsageContext,
  type Writer,
} from "../server/services/usage.ts";
import { testDb } from "./sqlite.ts";

const catalog: Catalog = {
  meters: {
    "t.credits": "credits",
    "t.posts": "counter",
    "t.bytes": "gauge",
    "t.calls": "metered",
  },
  plans: {
    small: { name: "Small", allowances: { "t.credits": 100, "t.posts": 2, "t.bytes": 1000 } },
    big: { name: "Big", allowances: { "t.credits": 1000, "t.calls": null } },
  },
};

const NOW = Date.UTC(2026, 11, 9, 12);
const NEXT_MONTH = Date.UTC(2027, 0, 2);
const APP: Writer = { clientId: "client-1", app: "t" };
/** A second client of the same app, and a client of another app. */
const APP2: Writer = { clientId: "client-2", app: "t" };
const OTHER: Writer = { clientId: "client-3", app: "u" };

let db: ReturnType<typeof testDb>;

const at = (now = NOW): UsageContext => ({ db, catalog, now });

const hold = (amount: number, key: string, extra: { meter?: string; orgId?: string } = {}) => ({
  orgId: extra.orgId ?? "org1",
  meter: extra.meter ?? "t.credits",
  amount,
  idempotencyKey: key,
  ttlSeconds: 60,
  ref: null,
});

async function reserved(amount: number, key: string, now = NOW, meter = "t.credits") {
  const result = await reserve(at(now), APP, hold(amount, key, { meter }));
  if (!result.reserved) throw new Error(`refused: ${result.error}`);
  return result.reservationId;
}

async function state(meter = "t.credits", now = NOW) {
  const view = await getAllowances(db, catalog, "org1", now);
  const row = view.allowances.find((a) => a.meter === meter);
  return row && { used: row.used, reserved: row.reserved, remaining: row.remaining };
}

const assign = (planId: string, status: "active" | "past_due" | "canceled" = "active", now = NOW) =>
  assignPlan(at(now), "admin", { orgId: "org1", planId, status });

const count = (table: string) => db.rows<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)[0]?.n;

beforeEach(async () => {
  db = testDb();
  await assign("small");
});

describe("reserve", () => {
  it("holds up to the cap and no further", async () => {
    await reserved(60, "a");
    expect(await reserve(at(), APP, hold(41, "b"))).toMatchObject({
      reserved: false,
      error: "insufficient_credits",
      decision: { allowed: false, remaining: 40, reason: "insufficient_credits" },
    });
    await reserved(40, "c");
    expect(await state()).toEqual({ used: 0, reserved: 100, remaining: 0 });
  });

  it("changes nothing when repeated with the same key", async () => {
    const first = await reserve(at(), APP, hold(60, "a"));
    const again = await reserve(at(), APP, hold(60, "a"));
    expect(again).toMatchObject({ reserved: true });
    expect(again.reserved && first.reserved && again.reservationId === first.reservationId).toBe(
      true,
    );
    expect(await state()).toEqual({ used: 0, reserved: 60, remaining: 40 });
    expect(count("ledger")).toBe(1);
  });

  it("refuses a key reused for something else", async () => {
    await reserved(10, "a");
    await expect(reserve(at(), APP, hold(11, "a"))).rejects.toMatchObject({
      code: "idempotency_conflict",
    });
    await record(at(), APP, [{ id: "e", orgId: "org1", meter: "t.posts", value: 1, at: null }]);
    await expect(reserve(at(), APP, hold(1, "e", { meter: "t.posts" }))).rejects.toMatchObject({
      code: "idempotency_conflict",
    });
  });

  it("keeps each app's keys apart", async () => {
    await reserved(10, "a");
    expect(await reserve(at(), APP2, hold(10, "a"))).toMatchObject({ reserved: true });
    expect(await state()).toMatchObject({ reserved: 20 });
  });

  it("looks again at a key that was refused", async () => {
    expect(await reserve(at(), APP, hold(101, "a"))).toMatchObject({ reserved: false });
    await assign("big");
    expect(await reserve(at(), APP, hold(101, "a"))).toMatchObject({ reserved: true });
  });

  it("refuses an organization with no plan, and a meter outside the plan", async () => {
    expect(await reserve(at(), APP, hold(1, "a", { orgId: "nobody" }))).toMatchObject({
      reserved: false,
      decision: { reason: "no_plan", remaining: 0 },
    });
    expect(await check(at(), APP, { orgId: "org1", meter: "t.calls", amount: 1 })).toMatchObject({
      allowed: false,
      reason: "no_plan",
    });
    expect(count("reservation")).toBe(0);
  });

  it("rejects a meter that does not exist", async () => {
    await expect(reserve(at(), APP, hold(1, "a", { meter: "t.nope" }))).rejects.toMatchObject({
      code: "unknown_meter",
    });
  });

  it("uses quota_exceeded for meters that are not credits", async () => {
    expect(await reserve(at(), APP, hold(3, "a", { meter: "t.posts" }))).toMatchObject({
      error: "quota_exceeded",
    });
  });
});

describe("commit and release", () => {
  it("records the actual amount once and returns the rest", async () => {
    const id = await reserved(60, "a");
    expect(await commit(at(), APP, id, 25)).toEqual({ reservationId: id, committed: 25 });
    expect(await commit(at(), APP, id, 25)).toEqual({ reservationId: id, committed: 25 });
    // A repeat with another amount returns the first result.
    expect(await commit(at(), APP, id, 50)).toEqual({ reservationId: id, committed: 25 });
    expect(await state()).toEqual({ used: 25, reserved: 0, remaining: 75 });
    expect(count("outbox")).toBe(1);
  });

  it("caps a commit at the reservation plus 10%", async () => {
    const id = await reserved(90, "a");
    expect(await commit(at(), APP, id, 1e12)).toEqual({ reservationId: id, committed: 99 });
    expect(await state()).toEqual({ used: 99, reserved: 0, remaining: 1 });
    expect(db.rows("SELECT value FROM outbox")).toEqual([{ value: 99 }]);
  });

  it("bounds the debt many reservations can leave, and carries it over", async () => {
    const ids = [];
    for (let i = 0; i < 10; i++) ids.push(await reserved(10, `k${i}`));
    for (const id of ids) await commit(at(), APP, id, 1e12);
    // 100 reserved, so at most 110 recorded.
    expect(await state()).toEqual({ used: 110, reserved: 0, remaining: 0 });
    expect(await reserve(at(), APP, hold(1, "b"))).toMatchObject({ reserved: false });
    expect(await state("t.credits", NEXT_MONTH)).toEqual({ used: 0, reserved: 0, remaining: 90 });
    expect(await state("t.credits", Date.UTC(2027, 1, 2))).toMatchObject({ remaining: 90 });
  });

  it("never creates debt with commits of expired reservations", async () => {
    const ids = [];
    for (let i = 0; i < 5; i++) {
      const now = NOW + i * 120_000;
      ids.push(await reserved(100, `k${i}`, now));
      await sweepExpired(at(now + 61_000));
    }
    const committed = [];
    for (const id of ids) committed.push((await commit(at(), APP, id, 100)).committed);
    expect(committed).toEqual([100, 0, 0, 0, 0]);
    expect(await state()).toEqual({ used: 100, reserved: 0, remaining: 0 });
  });

  it("does not charge an expired reservation against what another one holds", async () => {
    const late = await reserved(60, "a");
    await sweepExpired(at(NOW + 61_000));
    await reserved(70, "b", NOW + 62_000);
    expect(await commit(at(NOW + 63_000), APP, late, 60)).toMatchObject({ committed: 30 });
  });

  it("releases once, and then cannot commit", async () => {
    const id = await reserved(60, "a");
    await release(at(), APP, id);
    await release(at(), APP, id);
    expect(await state()).toEqual({ used: 0, reserved: 0, remaining: 100 });
    await expect(commit(at(), APP, id, 10)).rejects.toMatchObject({ code: "reservation_closed" });
    await expect(reserve(at(), APP, hold(60, "a"))).rejects.toMatchObject({
      code: "reservation_closed",
    });
  });

  it("cannot release what was committed", async () => {
    const id = await reserved(60, "a");
    await commit(at(), APP, id, 60);
    await expect(release(at(), APP, id)).rejects.toMatchObject({ code: "reservation_closed" });
    expect(await state()).toMatchObject({ used: 60, reserved: 0 });
  });

  it("hides one app's reservations from another", async () => {
    const id = await reserved(60, "a");
    await expect(commit(at(), APP2, id, 1)).rejects.toMatchObject({ status: 404 });
    await expect(release(at(), APP2, id)).rejects.toMatchObject({ status: 404 });
    expect(await state()).toMatchObject({ reserved: 60 });
  });
});

describe("sweep", () => {
  it("releases only reservations past their TTL", async () => {
    await reserved(30, "a");
    await reserve(at(), APP, { ...hold(20, "b"), ttlSeconds: 3600 });
    expect(await sweepExpired(at(NOW + 61_000))).toBe(1);
    expect(await sweepExpired(at(NOW + 61_000))).toBe(0);
    expect(await state()).toEqual({ used: 0, reserved: 20, remaining: 80 });
  });

  it("still records work committed after the reservation expired", async () => {
    const id = await reserved(30, "a");
    await sweepExpired(at(NOW + 61_000));
    await commit(at(NOW + 62_000), APP, id, 30);
    expect(await state()).toEqual({ used: 30, reserved: 0, remaining: 70 });
  });
});

describe("record", () => {
  const event = { id: "e1", orgId: "org1", meter: "t.posts", value: 5, at: null };

  it("counts each id once, even past the cap", async () => {
    expect(await record(at(), APP, [event, event])).toEqual({
      inserted: 1,
      duplicates: 1,
      rejected: [],
    });
    expect(await record(at(), APP, [event])).toMatchObject({ inserted: 0, duplicates: 1 });
    expect(await state("t.posts")).toEqual({ used: 5, reserved: 0, remaining: 0 });
    expect(count("outbox")).toBe(1);
  });

  it("rejects unknown meters and gauges", async () => {
    const result = await record(at(), APP, [
      { ...event, meter: "t.nope" },
      { ...event, meter: "t.bytes" },
    ]);
    expect(result.rejected.map((r) => r.error)).toEqual(["unknown_meter", "not_for_gauges"]);
    expect(count("ledger")).toBe(0);
  });

  it("starts a counter again each month", async () => {
    await record(at(), APP, [event]);
    expect(await state("t.posts", NEXT_MONTH)).toEqual({ used: 0, reserved: 0, remaining: 2 });
  });

  it("refuses credits, which must be reserved first", async () => {
    const result = await record(at(), APP, [{ ...event, meter: "t.credits", value: 1e12 }]);
    expect(result.rejected).toEqual([{ id: "e1", error: "not_for_credits" }]);
    expect(await state()).toEqual({ used: 0, reserved: 0, remaining: 100 });
  });

  it("has no cap on a metered meter", async () => {
    await assign("big");
    await record(at(), APP, [{ ...event, meter: "t.calls", value: 1e9 }]);
    expect(await check(at(), APP, { orgId: "org1", meter: "t.calls", amount: 1e12 })).toMatchObject(
      {
        allowed: true,
        remaining: null,
      },
    );
  });
});

describe("gauge", () => {
  const level = (value: number, key: string, asOf: number) =>
    setGauge(at(), APP, {
      orgId: "org1",
      meter: "t.bytes",
      value,
      asOf,
      idempotencyKey: key,
    });

  it("sets the level, ignores older measurements and repeats, and never resets", async () => {
    expect(await level(900, "g1", NOW)).toEqual({ applied: true, duplicate: false });
    expect(await level(100, "g0", NOW - 1)).toEqual({ applied: false, duplicate: false });
    expect(await level(900, "g1", NOW + 1)).toEqual({ applied: false, duplicate: true });
    expect(await state("t.bytes", NEXT_MONTH)).toMatchObject({ used: 900, remaining: 100 });
    expect(await reserve(at(), APP, hold(101, "a", { meter: "t.bytes" }))).toMatchObject({
      reserved: false,
    });
    await level(0, "g2", NOW);
    expect(await state("t.bytes")).toMatchObject({ used: 0, remaining: 1000 });
  });

  it("cannot be frozen by a measurement from the future", async () => {
    await expect(level(1000, "far", Date.UTC(9999, 0, 1))).rejects.toMatchObject({
      code: "as_of_in_future",
    });
    // A clock a little ahead counts as now.
    expect(await level(900, "skew", NOW + MAX_SKEW_MS)).toMatchObject({ applied: true });
    expect(db.rows("SELECT gauge_as_of AS t FROM balance WHERE meter = 't.bytes'")).toEqual([
      { t: NOW },
    ]);
  });

  it("is only for gauges", async () => {
    await expect(
      setGauge(at(), APP, {
        orgId: "org1",
        meter: "t.posts",
        value: 1,
        asOf: NOW,
        idempotencyKey: "g",
      }),
    ).rejects.toMatchObject({ code: "not_a_gauge" });
  });
});

describe("least privilege", () => {
  const event = { id: "e", orgId: "org1", meter: "t.posts", value: 1, at: null };

  it("owns only the meters under the app's own name", () => {
    expect(ownsMeter("t", "t.posts")).toBe(true);
    expect(ownsMeter("t", "tt.posts")).toBe(false);
    expect(ownsMeter("t", "t")).toBe(false);
    expect(ownsMeter("", ".posts")).toBe(false);
  });

  it("refuses every write on another app's meter and changes nothing", async () => {
    const refused = { status: 403, code: "meter_not_allowed" };
    const ask = { orgId: "org1", meter: "t.credits", amount: 1 };
    await expect(check(at(), OTHER, ask)).rejects.toMatchObject(refused);
    await expect(reserve(at(), OTHER, hold(1, "a"))).rejects.toMatchObject(refused);
    await expect(
      setGauge(at(), OTHER, {
        orgId: "org1",
        meter: "t.bytes",
        value: 1000,
        asOf: NOW,
        idempotencyKey: "g",
      }),
    ).rejects.toMatchObject(refused);
    expect((await record(at(), OTHER, [event])).rejected).toEqual([
      { id: "e", error: "meter_not_allowed" },
    ]);
    expect(count("ledger")).toBe(0);
    expect(count("balance")).toBe(0);
  });

  it("hides a reservation once the client belongs to another app", async () => {
    const id = await reserved(10, "a");
    const moved = { ...APP, app: "u" };
    await expect(commit(at(), moved, id, 1)).rejects.toMatchObject({ status: 404 });
    await expect(release(at(), moved, id)).rejects.toMatchObject({ status: 404 });
  });

  it("shows a client only its app's meters, and no plan without one", async () => {
    await record(at(), APP, [event]);
    const own = await getAllowances(db, catalog, "org1", NOW, "t");
    expect(own).toMatchObject({ planId: "small" });
    expect(own.allowances.length).toBeGreaterThan(0);
    expect(await getAllowances(db, catalog, "org1", NOW, "u")).toEqual({
      orgId: "org1",
      planId: null,
      status: null,
      allowances: [],
    });
  });

  it("gives a client nothing until the operator registers it, and takes it back", async () => {
    expect(await appOfClient(db, "c1")).toBeNull();
    await registerClient(at(), "admin", { clientId: "c1", app: "t" });
    expect(await appOfClient(db, "c1")).toBe("t");
    await removeClient(at(), "admin", "c1");
    expect(await appOfClient(db, "c1")).toBeNull();
    expect(db.rows("SELECT 1 FROM audit_event WHERE action LIKE 'client.%'")).toHaveLength(2);
  });
});

describe("keys", () => {
  const event = { id: "job", orgId: "org1", meter: "t.posts", value: 1, at: null };

  it("are per meter, so one job id can count on two meters", async () => {
    await reserved(1, "job");
    expect(await record(at(), APP, [event])).toMatchObject({ inserted: 1, duplicates: 0 });
  });

  it("report a different write under a used key instead of dropping it", async () => {
    await record(at(), APP, [event]);
    for (const other of [
      { ...event, value: 2 },
      { ...event, orgId: "org2" },
    ]) {
      expect(await record(at(), APP, [other])).toMatchObject({
        duplicates: 0,
        rejected: [{ id: "job", error: "idempotency_conflict" }],
      });
    }
    await expect(reserve(at(), APP, hold(1, "job", { meter: "t.posts" }))).rejects.toMatchObject({
      code: "idempotency_conflict",
    });
    await reserved(1, "r");
    const level = { orgId: "org1", meter: "t.bytes", value: 5, asOf: NOW, idempotencyKey: "g" };
    await setGauge(at(), APP, level);
    await expect(setGauge(at(), APP, { ...level, value: 6 })).rejects.toMatchObject({
      code: "idempotency_conflict",
    });
  });

  it("send the provider a different key for each meter", async () => {
    await record(at(), APP, [event, { ...event, meter: "t.calls" }]);
    expect(db.rows("SELECT export_key AS k FROM outbox ORDER BY k")).toEqual([
      { k: "client-1:t.calls:job" },
      { k: "client-1:t.posts:job" },
    ]);
  });
});

describe("plans", () => {
  it("keeps access for 7 days past due, and saving again does not restart it", async () => {
    await assign("small", "past_due");
    await assign("small", "past_due", NOW + GRACE_MS - 1);
    const ask = { orgId: "org1", meter: "t.credits", amount: 1 };
    expect(await check(at(NOW + GRACE_MS - 1), APP, ask)).toMatchObject({ allowed: true });
    expect(await check(at(NOW + GRACE_MS), APP, ask)).toMatchObject({ reason: "no_plan" });
  });

  it("gives nothing when canceled", async () => {
    await assign("small", "canceled");
    expect(await reserve(at(), APP, hold(1, "a"))).toMatchObject({ reserved: false });
  });

  it("does not turn a downgrade into debt", async () => {
    await assign("big");
    await commit(at(), APP, await reserved(500, "a"), 500);
    await assign("small");
    expect(await state()).toMatchObject({ remaining: 0 });
    expect(await state("t.credits", NEXT_MONTH)).toMatchObject({ remaining: 100 });
  });

  it("rejects a plan that does not exist", async () => {
    await expect(assign("huge")).rejects.toMatchObject({ code: "unknown_plan" });
    await expect(assign("constructor")).rejects.toMatchObject({ code: "unknown_plan" });
  });
});

describe("adjustments", () => {
  const give = (amount: number, key: string) =>
    adjustBalance(at(), "admin", {
      orgId: "org1",
      meter: "t.credits",
      amount,
      reason: "top up",
      key,
    });

  it("adjusts and audits once per form key, and keeps bought credits", async () => {
    await give(50, "k1");
    await give(50, "k1");
    expect(await state()).toMatchObject({ remaining: 150 });
    expect(db.rows("SELECT 1 FROM audit_event WHERE action = 'balance.adjust'")).toHaveLength(1);
    // 120 used: 100 from the grant and 20 of the 50 bought.
    await commit(at(), APP, await reserved(120, "a"), 120);
    expect(await state("t.credits", NEXT_MONTH)).toMatchObject({ remaining: 130 });
  });

  it("says so when a used form key carries a different change", async () => {
    await give(50, "k1");
    await expect(give(70, "k1")).rejects.toMatchObject({
      code: "form_already_used_reload_the_page",
    });
    expect(await state()).toMatchObject({ remaining: 150 });
  });

  it("can take away", async () => {
    await give(-40, "k2");
    expect(await state()).toMatchObject({ remaining: 60 });
  });
});

describe("isOperator", () => {
  it("is nobody unless listed", () => {
    expect(isOperator(undefined, "u1")).toBe(false);
    expect(isOperator("", "")).toBe(false);
    expect(isOperator("u1, u2", "u2")).toBe(true);
    expect(isOperator("u10", "u1")).toBe(false);
  });
});
