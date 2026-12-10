import { describe, expect, it, vi } from "vite-plus/test";
import { createUsageClient } from "../src/usage.ts";

function client(respond: () => Response | Promise<Response>) {
  const fetcher = vi.fn(async (_url: URL, _init: RequestInit) => respond());
  const usage = createUsageClient({
    url: "https://billing.example.com",
    token: () => "machine-token",
    fetch: fetcher as unknown as typeof fetch,
  });
  return { usage, fetcher };
}

const unavailable = { allowed: false, reason: "billing_unavailable" };

describe("createUsageClient", () => {
  it("sends the token over https only, except locally or through a binding", () => {
    const make =
      (url: string, extra: { fetch?: typeof fetch } = {}) =>
      () =>
        createUsageClient({ url, token: () => "t", ...extra });
    expect(make("ftp://x")).toThrow();
    expect(make("http://billing.example.com")).toThrow();
    expect(make("http://localhost:5183")).not.toThrow();
    expect(make("http://billing", { fetch })).not.toThrow();
  });

  it("reserves with the token, the key and no redirect following", async () => {
    const answer = {
      allowed: true,
      remaining: 40,
      resetsAt: null,
      reservationId: "r1",
      expiresAt: "2026-12-09T00:00:00.000Z",
    };
    const { usage, fetcher } = client(() => Response.json(answer, { status: 201 }));
    const result = await usage.reserve("org1", "demo.credits", 60, { key: "job-1", ttl: 30 });
    expect(result).toMatchObject({ allowed: true, reservationId: "r1", remaining: 40 });
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://billing.example.com/v1/reservations");
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer machine-token");
    expect(JSON.parse(init?.body as string)).toEqual({
      orgId: "org1",
      meter: "demo.credits",
      amount: 60,
      idempotencyKey: "job-1",
      ttlSeconds: 30,
    });
  });

  it("passes a refusal through", async () => {
    const answer = {
      error: "insufficient_credits",
      allowed: false,
      remaining: 3,
      resetsAt: null,
      reason: "insufficient_credits",
    };
    const { usage } = client(() => Response.json(answer, { status: 402 }));
    expect(await usage.reserve("org1", "demo.credits", 60, { key: "k" })).toMatchObject({
      allowed: false,
      reason: "insufficient_credits",
      remaining: 3,
    });
  });

  it("fails closed when the server is down, redirects, errors or talks nonsense", async () => {
    const answers = [
      () => Promise.reject(new Error("offline")),
      () => new Response(null, { status: 302, headers: { location: "https://elsewhere" } }),
      () => Response.json({ error: "boom" }, { status: 500 }),
      () => new Response("<html>", { status: 200 }),
      () => Response.json({ allowed: "yes" }, { status: 201 }),
      // A yes with no reservation id is not a reservation.
      () => Response.json({ allowed: true, remaining: 1, resetsAt: null }, { status: 201 }),
    ];
    for (const answer of answers) {
      const { usage } = client(answer);
      const result = await usage.reserve("org1", "demo.credits", 1, { key: "k" });
      expect(result).toMatchObject(unavailable);
    }
  });

  it("says what a commit recorded", async () => {
    const { usage } = client(() => Response.json({ reservationId: "r1", committed: 11 }));
    expect(await usage.commit("r1", 50)).toEqual({ ok: true, committed: 11 });
  });

  it("tells a retryable failure from a final one on commit", async () => {
    const closed = client(() => Response.json({ error: "reservation_closed" }, { status: 409 }));
    expect(await closed.usage.commit("r1", 5)).toEqual({ ok: false, error: "reservation_closed" });
    const down = client(() => Response.json({ error: "x" }, { status: 503 }));
    expect(await down.usage.release("r1")).toEqual({ ok: false, error: "billing_unavailable" });
  });

  it("does not throw when the token cannot be fetched", async () => {
    const usage = createUsageClient({
      url: "https://billing.example.com",
      token: () => Promise.reject(new Error("auth down")),
    });
    expect(await usage.record([])).toEqual({ ok: false, error: "billing_unavailable" });
  });
});
