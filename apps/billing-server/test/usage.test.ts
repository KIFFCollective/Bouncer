import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { Catalog } from "../server/plans.ts";
import { getAllowances, GRACE_MS } from "../server/services/balances.ts";
import { adjustBalance, assignPlan, isOperator } from "../server/services/operator.ts";
import {
  check,
  commit,
  record,
  release,
  reserve,
  setGauge,
  sweepExpired,
  type UsageContext,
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
const APP = "app-1";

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
    await expect(reserve(at(), APP, hold(1, "e"))).rejects.toMatchObject({
      code: "idempotency_conflict",
    });
  });

  it("keeps each app's keys apart", async () => {
    await reserved(10, "a");
    expect(await reserve(at(), "app-2", hold(10, "a"))).toMatchObject({ reserved: true });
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
    expect(await check(at(), { orgId: "org1", meter: "t.calls", amount: 1 })).toMatchObject({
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

  it("records a commit above the reservation, leaving a debt", async () => {
    const id = await reserved(90, "a");
    await commit(at(), APP, id, 130);
    expect(await state()).toEqual({ used: 130, reserved: 0, remaining: 0 });
    expect(await reserve(at(), APP, hold(1, "b"))).toMatchObject({ reserved: false });
    // The 30 over the grant are still owed next month.
    expect(await state("t.credits", NEXT_MONTH)).toEqual({ used: 0, reserved: 0, remaining: 70 });
    expect(await state("t.credits", Date.UTC(2027, 1, 2))).toMatchObject({ remaining: 70 });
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
    await expect(commit(at(), "app-2", id, 1)).rejects.toMatchObject({ status: 404 });
    await expect(release(at(), "app-2", id)).rejects.toMatchObject({ status: 404 });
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

  it("has no cap on a metered meter", async () => {
    await assign("big");
    await record(at(), APP, [{ ...event, meter: "t.calls", value: 1e9 }]);
    expect(await check(at(), { orgId: "org1", meter: "t.calls", amount: 1e12 })).toMatchObject({
      allowed: true,
      remaining: null,
    });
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
    expect(await level(100, "g1", NOW + 1)).toEqual({ applied: false, duplicate: true });
    expect(await state("t.bytes", NEXT_MONTH)).toMatchObject({ used: 900, remaining: 100 });
    expect(await reserve(at(), APP, hold(101, "a", { meter: "t.bytes" }))).toMatchObject({
      reserved: false,
    });
    await level(0, "g2", NOW + 2);
    expect(await state("t.bytes")).toMatchObject({ used: 0, remaining: 1000 });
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

describe("plans", () => {
  it("keeps access for 7 days past due, and saving again does not restart it", async () => {
    await assign("small", "past_due");
    await assign("small", "past_due", NOW + GRACE_MS - 1);
    const ask = { orgId: "org1", meter: "t.credits", amount: 1 };
    expect(await check(at(NOW + GRACE_MS - 1), ask)).toMatchObject({ allowed: true });
    expect(await check(at(NOW + GRACE_MS), ask)).toMatchObject({ reason: "no_plan" });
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
