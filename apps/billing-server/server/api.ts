// Shared by the `/v1` routes: who is calling, what they sent and how errors look. Routes
// stay thin; the rules are in server/services and server/access.ts.

import { ErrorCode, type Principal } from "@kiffcollective/bouncer-core";
import type { z } from "zod";
import { isUsageClient, statusFor } from "./access.ts";
import { getKit } from "./kit.ts";
import { database } from "./runtime.ts";
import { appOfClient } from "./services/clients.ts";
import { UsageError, type Writer } from "./services/usage.ts";

const MAX_BODY_CHARS = 64 * 1024;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** The caller's principal, or the response that refuses them. */
export async function authenticate(request: Request): Promise<Principal | Response> {
  const { principal, error } = await getKit().authenticate(request);
  if (principal !== null) return principal;
  const code = error ?? ErrorCode.Unauthenticated;
  return json(statusFor(code), { error: code });
}

/** A machine client that the operator has registered to an app, or the refusal. */
export async function writerFor(principal: Principal): Promise<Writer | Response> {
  const app = isUsageClient(principal) ? await appOfClient(database(), principal.id) : null;
  if (app === null) return json(403, { error: ErrorCode.Forbidden });
  return { clientId: principal.id, app };
}

export async function asUsageWriter(request: Request): Promise<Writer | Response> {
  const principal = await authenticate(request);
  return principal instanceof Response ? principal : writerFor(principal);
}

export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) throw new UsageError(400, "invalid_request");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new UsageError(400, "invalid_request");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new UsageError(400, "invalid_request");
  return parsed.data;
}

/** Runs a service call and turns a `UsageError` into its status and code. */
export async function respond(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof UsageError) return json(error.status, { error: error.code });
    throw error;
  }
}
