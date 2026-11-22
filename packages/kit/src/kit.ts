import { can, ErrorCode, type Principal } from "@kiffcollective/bouncer-core";
import { createAccessTokenVerifier } from "./access-token.ts";
import { resolveConfig, type KitConfig, type ResolvedKitConfig } from "./config.ts";
import { findCredential } from "./credentials.ts";
import { isSafeMethod, originAllowed } from "./csrf.ts";
import type { AuthResult } from "./result.ts";
import { fetchPrincipal } from "./session.ts";

/**
 * Hono middleware, typed by shape so the kit does not depend on Hono (SPEC D9). Void
 * route files accept plain Hono middleware before the handler (Void 1.4.0 docs,
 * `guide/server-routing.md`, "Per-route middleware").
 */
export type PermissionMiddleware = (
  c: { readonly req: { readonly raw: Request } },
  next: () => Promise<void>,
) => Promise<Response | undefined>;

/** One app's view of the auth server. Create one per app and reuse it. */
export interface Kit {
  readonly config: ResolvedKitConfig;
  /** The principal behind a request, or the reason there is none. Never throws. */
  authenticate(request: Request): Promise<AuthResult>;
  /** The principal behind a request, or null for anonymous and failed requests. */
  verify(request: Request): Promise<Principal | null>;
  /** True when the principal holds `resource:action`. */
  can(principal: Principal | null, resource: string, action: string): boolean;
  /**
   * Route middleware: answers 401, 403, 429 or 503 with `{ error }` unless the request's
   * principal holds `resource:action`. The handler can call `verify()` again for free.
   */
  requirePermission(resource: string, action: string): PermissionMiddleware;
}

export function createKit(config: KitConfig): Kit {
  const resolved = resolveConfig(config);
  // One result per Request object, so middleware and handler share a single auth call.
  const results = new WeakMap<Request, Promise<AuthResult>>();
  const verifyAccessToken = createAccessTokenVerifier(resolved);

  function authenticate(request: Request): Promise<AuthResult> {
    let result = results.get(request);
    if (result === undefined) {
      result = authenticateOnce(resolved, verifyAccessToken, request);
      results.set(request, result);
    }
    return result;
  }

  return {
    config: resolved,
    authenticate,
    async verify(request) {
      return (await authenticate(request)).principal;
    },
    can,
    requirePermission(resource, action) {
      return async (c, next) => {
        const { principal, error } = await authenticate(c.req.raw);
        if (principal === null) {
          const code = error ?? ErrorCode.Unauthenticated;
          return errorResponse(statusFor(code), code);
        }
        if (!can(principal, resource, action)) return errorResponse(403, ErrorCode.Forbidden);
        await next();
        return undefined;
      };
    },
  };
}

/** Applies the rules in SPEC 9. Every failure returns no principal (fail closed). */
async function authenticateOnce(
  config: ResolvedKitConfig,
  verifyAccessToken: (token: string) => Promise<AuthResult>,
  request: Request,
): Promise<AuthResult> {
  const credential = findCredential(request);
  if (credential === null) return { principal: null, error: null };

  switch (credential.kind) {
    case "session":
      // The origin is checked before the session, so a forged write never reaches auth.
      if (!isSafeMethod(request.method) && !originAllowed(request, config.allowedOrigins)) {
        return { principal: null, error: ErrorCode.OriginNotAllowed };
      }
      return fetchPrincipal(config, { cookie: credential.cookie }, "session");
    case "apiKey":
      // Browsers never attach an Authorization header on their own, so no origin check.
      return fetchPrincipal(config, { authorization: `Bearer ${credential.key}` }, "apiKey");
    case "bearer":
      // Checked locally against the JWKS (D5). A failure never falls through to the
      // session cookie (SPEC 9, rule 2).
      return verifyAccessToken(credential.token);
  }
}

function statusFor(code: ErrorCode): number {
  switch (code) {
    case ErrorCode.OriginNotAllowed:
    case ErrorCode.Forbidden:
      return 403;
    case ErrorCode.AuthUnavailable:
      return 503;
    case ErrorCode.RateLimited:
      return 429;
    default:
      return 401;
  }
}

function errorResponse(status: number, error: ErrorCode): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
