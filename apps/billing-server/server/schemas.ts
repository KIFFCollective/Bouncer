// Request body shapes. Limits keep a single request small and amounts exact in SQLite.

import { z } from "zod";

/** Largest amount in one call or one adjustment. */
const MAX_AMOUNT = 1e12;
const MAX_TTL_SECONDS = 24 * 60 * 60;
/** Each event is a few queries, and a Worker request has a query limit. */
const MAX_EVENTS = 50;

export const orgId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
export const meter = z
  .string()
  .max(100)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
const key = z.string().regex(/^[\x21-\x7e]{1,200}$/);
const amount = z.number().int().min(1).max(MAX_AMOUNT);
const level = z.number().int().min(0).max(MAX_AMOUNT);
const time = z.iso.datetime({ offset: true }).transform((value) => Date.parse(value));

export const checkBody = z.object({ orgId, meter, amount });

export const reserveBody = z.object({
  orgId,
  meter,
  amount,
  idempotencyKey: key,
  ttlSeconds: z.number().int().min(1).max(MAX_TTL_SECONDS).default(900),
  ref: z.string().max(200).nullable().default(null),
});

export const commitBody = z.object({ amount: level });

export const eventsBody = z
  .array(z.object({ id: key, orgId, meter, value: amount, at: time.nullable().default(null) }))
  .min(1)
  .max(MAX_EVENTS);

export const gaugeBody = z.object({ value: level, idempotencyKey: key, asOf: time.optional() });

export const assignBody = z.object({
  orgId,
  planId: z.string().min(1).max(100),
  status: z.enum(["active", "past_due", "canceled"]),
});

const clientId = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);

/** `app` is the first part of the app's meter names. */
export const clientBody = z.object({
  clientId,
  app: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
});

export const removeClientBody = z.object({ clientId });

export const adjustBody = z.object({
  orgId,
  meter,
  amount: z.number().int().min(-MAX_AMOUNT).max(MAX_AMOUNT),
  reason: z.string().trim().min(3).max(500),
  key,
});
