import {
  ACCESS_TOKEN_TYPE,
  Claim,
  ErrorCode,
  intersectPermissions,
  isPermission,
  JWKS_PATH,
  type Permission,
  type Principal,
} from "@kiffcollective/bouncer-core";
import { createRemoteJWKSet, customFetch, errors, type JWTPayload, jwtVerify } from "jose";
import type { ResolvedKitConfig } from "./config.ts";
import type { AuthResult } from "./result.ts";
import { AUTH_TIMEOUT_MS } from "./session.ts";

/**
 * Verifies OAuth access tokens locally against the auth server's JWKS (SPEC D5). The key
 * set is fetched once and cached by `jose`, which refetches when it meets an unknown key.
 */
export function createAccessTokenVerifier(
  config: ResolvedKitConfig,
): (token: string) => Promise<AuthResult> {
  const jwks = createRemoteJWKSet(config.jwksUrl ?? new URL(JWKS_PATH, config.authUrl), {
    timeoutDuration: AUTH_TIMEOUT_MS,
    [customFetch]: config.fetch,
  });

  return async (token) => {
    if (token === "") return failure(ErrorCode.InvalidCredential);
    let payload: JWTPayload;
    try {
      // SPEC 9 rule 3: signature, `iss`, `aud` (this app), `exp`, and `typ: at+jwt`, which
      // rejects session JWTs and ID tokens. Opaque tokens are not JWTs and fail here (D5).
      ({ payload } = await jwtVerify(token, jwks, {
        issuer: config.issuer,
        audience: config.audience,
        typ: ACCESS_TOKEN_TYPE,
        requiredClaims: ["exp", "iat", "sub", "client_id"],
      }));
    } catch (error) {
      if (error instanceof errors.JWTClaimValidationFailed && error.claim === "aud") {
        return failure(ErrorCode.WrongAudience);
      }
      // Faults in the token itself. Anything else (the JWKS could not be fetched or read)
      // means auth is unavailable. Both fail closed; only the status differs.
      return failure(isTokenFault(error) ? ErrorCode.InvalidCredential : ErrorCode.AuthUnavailable);
    }
    const principal = tokenPrincipal(payload);
    return principal === null ? failure(ErrorCode.InvalidCredential) : { principal, error: null };
  };
}

/**
 * Builds the principal from a verified token (SPEC 10). Claims are trusted only because
 * the signature, issuer and audience have been checked (SPEC 9, rule 4).
 * - Machine token (`bouncer_machine`): acts as its client, with its admin-assigned scopes.
 * - User token: its scopes narrowed to the role permissions in `entitlements`.
 * Scopes that are not permissions (such as `openid`) are dropped. The vocabulary itself is
 * the auth server's concern now (D49): the kit checks the `resource:action` format only,
 * because each deployment loads different manifests.
 */
export function tokenPrincipal(payload: JWTPayload): Principal | null {
  const sub = payload.sub;
  const clientId = payload["client_id"];
  if (typeof sub !== "string" || sub === "") return null;
  if (typeof clientId !== "string" || clientId === "") return null;
  const scopes = typeof payload["scope"] === "string" ? payload["scope"].split(" ") : [];
  const scopePermissions = catalogPermissions(scopes);

  if (payload[Claim.machine] === true) {
    // A machine token's subject is its client. Anything else is not a token we issued.
    if (sub !== clientId) return null;
    return {
      id: clientId,
      name: null,
      kind: "client",
      credentialKind: "accessToken",
      credentialId: clientId,
      ownerUserId: null,
      orgId: null,
      roles: [],
      permissions: scopePermissions,
    };
  }

  const roles = stringArray(payload[Claim.roles]);
  const entitlements = catalogPermissions(stringArray(payload[Claim.entitlements]));
  const name = payload[Claim.name];
  const orgId = payload[Claim.orgId];
  return {
    id: sub,
    name: typeof name === "string" && name !== "" ? name : null,
    kind: "user",
    credentialKind: "accessToken",
    credentialId: clientId,
    ownerUserId: null,
    orgId: typeof orgId === "string" && orgId !== "" ? orgId : null,
    roles,
    permissions: intersectPermissions(scopePermissions, entitlements),
  };
}

function isTokenFault(error: unknown): boolean {
  return (
    error instanceof errors.JWTClaimValidationFailed ||
    error instanceof errors.JWTExpired ||
    error instanceof errors.JWTInvalid ||
    error instanceof errors.JWSInvalid ||
    error instanceof errors.JWSSignatureVerificationFailed ||
    error instanceof errors.JWKSNoMatchingKey ||
    error instanceof errors.JWKSMultipleMatchingKeys ||
    error instanceof errors.JOSEAlgNotAllowed ||
    error instanceof errors.JOSENotSupported
  );
}

function catalogPermissions(values: readonly string[]): Permission[] {
  return [...new Set(values.filter(isPermission))].sort();
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function failure(error: ErrorCode): AuthResult {
  return { principal: null, error };
}
