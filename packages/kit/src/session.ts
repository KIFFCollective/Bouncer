import { type CredentialKind, ErrorCode, PRINCIPAL_PATH } from "@kiffcollective/bouncer-core";
import type { ResolvedKitConfig } from "./config.ts";
import { parsePrincipal } from "./principal.ts";
import type { AuthResult } from "./result.ts";

/** How long to wait for the auth server before failing closed. */
export const AUTH_TIMEOUT_MS = 5000;

/**
 * Asks the auth server who owns a session cookie or API key (SPEC D4). Both are validated
 * live on every call, so signing out or revoking a key takes effect at once (SPEC 10).
 * `headers` carries the credential: `cookie`, or `authorization: Bearer bnc_…`.
 */
export async function fetchPrincipal(
  config: ResolvedKitConfig,
  headers: Record<string, string>,
  expected: CredentialKind,
): Promise<AuthResult> {
  let response: Response;
  try {
    response = await config.fetch(new URL(PRINCIPAL_PATH, config.authUrl), {
      method: "GET",
      headers: { ...headers, accept: "application/json" },
      // A redirect would mean the auth server is misconfigured. Do not follow it with
      // the credential attached.
      redirect: "manual",
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
  } catch {
    // Network failure or timeout. The error may echo request details, so it is dropped.
    return failure(ErrorCode.AuthUnavailable);
  }

  if (response.status === 401) return failure(ErrorCode.InvalidCredential);
  if (response.status === 429) return failure(ErrorCode.RateLimited);
  if (response.status !== 200) return failure(ErrorCode.AuthUnavailable);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return failure(ErrorCode.AuthUnavailable);
  }
  const principal =
    typeof body === "object" && body !== null && "principal" in body
      ? parsePrincipal(body.principal)
      : null;
  if (principal === null || principal.credentialKind !== expected) {
    return failure(ErrorCode.AuthUnavailable);
  }
  return { principal, error: null };
}

function failure(error: ErrorCode): AuthResult {
  return { principal: null, error };
}
