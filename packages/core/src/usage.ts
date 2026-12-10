/**
 * Types shared by the billing server and the kit's usage client (SPEC 18, D29, D34). A
 * meter is a named thing that is counted, such as `paparazzi.sandbox_seconds`. Amounts are
 * whole numbers in the meter's own unit.
 */

/**
 * How a meter is limited (D29):
 * - `gauge`: a level that goes up and down, such as stored bytes, with a cap.
 * - `counter`: a count that resets each period, with a cap.
 * - `credits`: a prepaid balance, reserved before work and committed after.
 * - `metered`: recorded and charged later; a cap is optional.
 */
export type MeterKind = "gauge" | "counter" | "credits" | "metered";

export type UsageRefusalReason =
  | "quota_exceeded"
  | "insufficient_credits"
  /** The organization has no active plan, or its plan does not include the meter. */
  | "no_plan"
  /** Set by the kit when the billing server cannot be reached or answers badly (D37). */
  | "billing_unavailable";

export interface UsageDecision {
  readonly allowed: boolean;
  readonly meter: string;
  /** Units left. Null when the meter has no cap, or when it is not known. */
  readonly remaining: number | null;
  /** ISO time the period ends. Null for gauges, or when not known. */
  readonly resetsAt: string | null;
  readonly reason?: UsageRefusalReason;
}

/** One thing that happened, for `record()`. */
export interface UsageEvent {
  /** The idempotency key: an id the app already has, such as a delivery id. */
  readonly id: string;
  readonly orgId: string;
  readonly meter: string;
  readonly value: number;
  /** ISO time it happened. Defaults to now. */
  readonly at?: string;
}
