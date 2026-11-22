import { ValidationError } from "void/handler";
import { AccountError, type AuthHeaders } from "./services/accounts.ts";

/**
 * A redirect that carries Better Auth's `Set-Cookie` headers, so signing in, up or out
 * takes effect in the same response.
 */
export function redirectWithAuthHeaders(location: string, authHeaders: AuthHeaders): Response {
  const headers = new Headers({ location });
  for (const cookie of authHeaders.getSetCookie()) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

/** Runs a service call and shows an AccountError on its form field. */
export async function withFormErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AccountError) throw new ValidationError({ [error.field]: error.message });
    throw error;
  }
}

/**
 * Reads a native HTML form post (`application/x-www-form-urlencoded`). Void's
 * `withValidator` only accepts JSON, and the OAuth steps post natively so the browser
 * follows the final redirect itself. Returns null when the body does not match `schema`.
 */
export async function readForm<T>(
  c: { req: { parseBody(): Promise<Record<string, unknown>> } },
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
): Promise<T | null> {
  const body = await c.req.parseBody().catch(() => null);
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : null;
}
