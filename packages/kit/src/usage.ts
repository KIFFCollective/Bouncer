/**
 * `@kiffcollective/bouncer-kit/usage` (D38): the calls an app makes to the billing server
 * (SPEC 18). Plain `fetch`, no dependency, and a separate entry point so apps that do not
 * meter do not load it.
 *
 * Nothing here throws on a billing problem. A call that cannot get a clear answer says so
 * with `billing_unavailable` and `allowed: false` (fail closed, D37). An app may choose to
 * carry on for a cheap meter and send the same idempotency key later.
 */
import type { UsageDecision, UsageEvent, UsageRefusalReason } from "@kiffcollective/bouncer-core";

export type { UsageDecision, UsageEvent, UsageRefusalReason };

export interface UsageClientConfig {
  /** Base URL of the billing server, for example `https://billing.company.com`. */
  readonly url: string;
  /**
   * A machine access token with the `usage:write` scope, whose audience is the billing
   * server. The app caches it; this client asks on every call. Never logged.
   */
  readonly token: () => string | Promise<string>;
  /** Replaces global `fetch`, for example with a service binding's `fetch`. */
  readonly fetch?: typeof fetch;
}

export type Reservation =
  | (UsageDecision & {
      readonly allowed: true;
      readonly reservationId: string;
      readonly expiresAt: string;
    })
  | (UsageDecision & { readonly allowed: false });

/**
 * The result of a write that is not a yes or no question. `error` is `billing_unavailable`
 * (try again later with the same key or id; nothing is counted twice) or the billing
 * server's code, such as `reservation_closed` (do not retry).
 */
export type UsageWrite<T = object> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly error: string };

export interface RecordCounts {
  readonly inserted: number;
  readonly duplicates: number;
  readonly rejected: readonly { readonly id: string; readonly error: string }[];
}

export interface UsageClient {
  check(orgId: string, meter: string, amount: number): Promise<UsageDecision>;
  reserve(
    orgId: string,
    meter: string,
    amount: number,
    options: { readonly key: string; readonly ttl?: number; readonly ref?: string },
  ): Promise<Reservation>;
  /**
   * `committed` is what was recorded. It is less than `amount` when that is more than the
   * reservation plus 10%, or when the reservation had expired and less was left.
   */
  commit(reservationId: string, amount: number): Promise<UsageWrite<{ committed: number }>>;
  release(reservationId: string): Promise<UsageWrite>;
  /** At most 50 events a call. Not for credits meters, which go through `reserve`. */
  record(events: readonly UsageEvent[]): Promise<UsageWrite<RecordCounts>>;
  setGauge(
    orgId: string,
    meter: string,
    value: number,
    options: { readonly key: string; readonly asOf?: string },
  ): Promise<UsageWrite>;
}

/** How long to wait for the billing server before treating it as unreachable. */
const TIMEOUT_MS = 5000;

const REFUSALS = new Set(["quota_exceeded", "insufficient_credits", "no_plan"]);

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

export function createUsageClient(config: UsageClientConfig): UsageClient {
  const base = new URL(config.url);
  // Plain HTTP would show the token on the network. It is allowed on this machine, and
  // with a custom `fetch` (a service binding never leaves Cloudflare).
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  const plainAllowed = base.protocol === "http:" && (local || config.fetch !== undefined);
  if (base.protocol !== "https:" && !plainAllowed) {
    throw new Error("The billing server URL must use https.");
  }
  const doFetch = config.fetch ?? globalThis.fetch.bind(globalThis);

  /** Null when there is no usable answer. Errors are dropped: they may echo the request. */
  async function call(method: string, path: string, body?: unknown): Promise<Answer | null> {
    try {
      const response = await doFetch(new URL(path, base), {
        method,
        headers: {
          authorization: `Bearer ${await config.token()}`,
          accept: "application/json",
          "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // Never follow a redirect with the token attached.
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const parsed: unknown = await response.json();
      if (typeof parsed !== "object" || parsed === null) return null;
      return { status: response.status, body: parsed as Record<string, unknown> };
    } catch {
      return null;
    }
  }

  async function write(method: string, path: string, body?: unknown): Promise<UsageWrite> {
    const answer = await call(method, path, body);
    return answer?.status === 200 ? { ok: true } : { ok: false, error: errorCode(answer) };
  }

  return {
    async check(orgId, meter, amount) {
      const answer = await call("POST", "/v1/check", { orgId, meter, amount });
      const decision = answer?.status === 200 ? parseDecision(answer.body, meter) : null;
      return decision ?? unavailable(meter);
    },

    async reserve(orgId, meter, amount, options) {
      const answer = await call("POST", "/v1/reservations", {
        orgId,
        meter,
        amount,
        idempotencyKey: options.key,
        ...(options.ttl === undefined ? {} : { ttlSeconds: options.ttl }),
        ...(options.ref === undefined ? {} : { ref: options.ref }),
      });
      if (answer === null) return unavailable(meter);
      const decision = parseDecision(answer.body, meter);
      if (answer.status === 402 && decision !== null) return { ...decision, allowed: false };
      const { reservationId, expiresAt } = answer.body;
      if (
        answer.status === 201 &&
        decision?.allowed === true &&
        typeof reservationId === "string" &&
        typeof expiresAt === "string"
      ) {
        return { ...decision, allowed: true, reservationId, expiresAt };
      }
      return unavailable(meter);
    },

    async commit(reservationId, amount) {
      const path = `/v1/reservations/${encodeURIComponent(reservationId)}/commit`;
      const answer = await call("POST", path, { amount });
      const committed = answer?.body["committed"];
      return answer?.status === 200 && typeof committed === "number"
        ? { ok: true, committed }
        : { ok: false, error: errorCode(answer) };
    },

    release(reservationId) {
      return write("POST", `/v1/reservations/${encodeURIComponent(reservationId)}/release`);
    },

    async record(events) {
      const answer = await call("POST", "/v1/events", events);
      const { inserted, duplicates, rejected } = answer?.body ?? {};
      if (
        answer?.status === 200 &&
        typeof inserted === "number" &&
        typeof duplicates === "number" &&
        Array.isArray(rejected)
      ) {
        const list = rejected as RecordCounts["rejected"];
        return { ok: true, inserted, duplicates, rejected: list };
      }
      return { ok: false, error: errorCode(answer) };
    },

    setGauge(orgId, meter, value, options) {
      const path = `/v1/gauges/${encodeURIComponent(orgId)}/${encodeURIComponent(meter)}`;
      return write("PUT", path, {
        value,
        idempotencyKey: options.key,
        ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
      });
    },
  };
}

function errorCode(answer: Answer | null): string {
  const error = answer?.body["error"];
  // A 5xx is worth retrying whatever it says.
  return answer !== null && answer.status < 500 && typeof error === "string"
    ? error
    : "billing_unavailable";
}

function parseDecision(body: Record<string, unknown>, meter: string): UsageDecision | null {
  const { allowed, remaining, resetsAt, reason } = body;
  if (typeof allowed !== "boolean") return null;
  if (remaining !== null && typeof remaining !== "number") return null;
  if (resetsAt !== null && typeof resetsAt !== "string") return null;
  return {
    allowed,
    meter,
    remaining,
    resetsAt,
    ...(typeof reason === "string" && REFUSALS.has(reason)
      ? { reason: reason as UsageRefusalReason }
      : {}),
  };
}

function unavailable(meter: string): UsageDecision & { readonly allowed: false } {
  return {
    allowed: false,
    meter,
    remaining: null,
    resetsAt: null,
    reason: "billing_unavailable",
  };
}
