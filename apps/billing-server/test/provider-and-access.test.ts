import type { Principal } from "@kiffcollective/bouncer-core";
import { describe, expect, it, vi } from "vite-plus/test";
import { isUsageClient, mayReadAllowances } from "../server/access.ts";
import { catalog } from "../server/plans.ts";
import { manualProvider } from "../server/providers/manual.ts";
import type { BillingProvider } from "../server/providers/types.ts";
import { meter } from "../server/schemas.ts";
import { deliverOutbox, processInbox, receiveWebhook } from "../server/services/provider-sync.ts";
import { testDb } from "./sqlite.ts";

const NOW = Date.UTC(2026, 11, 9);

function principal(over: Partial<Principal>): Principal {
  return {
    id: "client-1",
    name: null,
    kind: "client",
    credentialKind: "accessToken",
    credentialId: "client-1",
    ownerUserId: null,
    orgId: null,
    roles: [],
    permissions: ["usage:write"],
    ...over,
  };
}

describe("access", () => {
  it("lets only a machine client with usage:write write", () => {
    expect(isUsageClient(principal({}))).toBe(true);
    expect(isUsageClient(principal({ permissions: ["billing:manage"] }))).toBe(false);
    // Even with the permission, a person or a key is refused.
    expect(isUsageClient(principal({ kind: "user" }))).toBe(false);
    expect(isUsageClient(principal({ kind: "apiKey" }))).toBe(false);
  });

  it("lets people read only their own organization", () => {
    const owner = principal({ kind: "user", orgId: "org1", permissions: ["billing:read"] });
    expect(mayReadAllowances(owner, "org1")).toBe(true);
    expect(mayReadAllowances(owner, "org2")).toBe(false);
    expect(mayReadAllowances({ ...owner, permissions: [] }, "org1")).toBe(false);
    // A client's write scope alone reads nothing here.
    expect(mayReadAllowances(principal({}), "org2")).toBe(false);
  });
});

describe("catalog", () => {
  it("names every meter so that the routes accept it and an app can own it", () => {
    for (const name of Object.keys(catalog.meters)) {
      expect(meter.safeParse(name).success, name).toBe(true);
    }
  });
});

const queue = (db: ReturnType<typeof testDb>) =>
  db
    .prepare(
      `INSERT INTO outbox (export_key, org_id, meter, value, at) VALUES ('a:1', 'o', 'm.x', 1, 0)`,
    )
    .run();

const waiting = (db: ReturnType<typeof testDb>) => db.rows("SELECT 1 FROM outbox").length;

describe("outbox", () => {
  it("drains with the manual provider", async () => {
    const db = testDb();
    await queue(db);
    expect(await deliverOutbox(db, manualProvider, NOW)).toBe(1);
    expect(waiting(db)).toBe(0);
  });

  it("keeps usage and backs off while the provider is down", async () => {
    const db = testDb();
    await queue(db);
    const exportUsage = vi.fn(() => Promise.reject(new Error("down")));
    const down: BillingProvider = { ...manualProvider, exportUsage };
    await deliverOutbox(db, down, NOW);
    await deliverOutbox(db, down, NOW + 1000);
    expect(exportUsage).toHaveBeenCalledTimes(1);
    expect(waiting(db)).toBe(1);
    expect(await deliverOutbox(db, manualProvider, NOW + 60_000)).toBe(1);
  });
});

describe("webhooks", () => {
  const fake: BillingProvider = {
    ...manualProvider,
    id: "fake",
    parseWebhook: async (request) => {
      if (request.headers.get("x-signature") !== "good") throw new Error("bad signature");
      return [{ eventId: "evt1", type: "subscription", customerId: "cus1" }];
    },
    fetchSubscription: () => Promise.resolve({ planId: "internal", status: "active" }),
  };
  const hook = (signature: string) =>
    new Request("https://billing.example.com/v1/webhooks/fake", {
      method: "POST",
      headers: { "x-signature": signature },
    });

  it("stores only verified events, once, and applies the current state", async () => {
    const db = testDb();
    await db
      .prepare(
        `INSERT INTO subject (org_id, plan_id, status, customer_id, updated_at)
         VALUES ('org1', 'free', 'canceled', 'cus1', 0)`,
      )
      .run();
    expect(await receiveWebhook(db, fake, hook("bad"), NOW)).toBe(false);
    expect(await receiveWebhook(db, fake, hook("good"), NOW)).toBe(true);
    expect(await receiveWebhook(db, fake, hook("good"), NOW)).toBe(true);
    expect(db.rows("SELECT 1 FROM webhook_inbox")).toHaveLength(1);
    expect(await processInbox(db, fake, NOW)).toBe(1);
    expect(await processInbox(db, fake, NOW)).toBe(0);
    expect(db.rows("SELECT plan_id, status FROM subject")).toEqual([
      { plan_id: "internal", status: "active" },
    ]);
  });

  it("tries again later when the provider cannot be reached", async () => {
    const db = testDb();
    await receiveWebhook(db, fake, hook("good"), NOW);
    const down = { ...fake, fetchSubscription: () => Promise.reject(new Error("down")) };
    expect(await processInbox(db, down, NOW)).toBe(0);
    expect(await processInbox(db, fake, NOW)).toBe(1);
  });
});
