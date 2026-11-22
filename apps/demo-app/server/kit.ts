import { createKit, type Kit, type PermissionMiddleware } from "@kiffcollective/bouncer-kit";
import { env } from "void/env";

let kit: Kit | null = null;

/**
 * The app's one kit instance (TECH_STACK 8.7). Created on first use, because env values
 * are only readable inside a request. Reusing it lets middleware and handlers share one
 * auth call per request.
 */
export function getKit(): Kit {
  if (kit === null) {
    const authUrl = env.BOUNCER_AUTH_URL.replace(/\/+$/, "");
    kit = createKit({
      authUrl,
      // The auth server's issuer is its origin (auth-server/server/auth-options.ts).
      issuer: new URL(authUrl).origin,
      audience: new URL(env.BOUNCER_APP_URL).origin,
    });
  }
  return kit;
}

/**
 * `requirePermission` for route files. Route modules load before any request, when env is
 * not readable yet, so the kit is looked up when the middleware runs.
 */
export function requirePermission(resource: string, action: string): PermissionMiddleware {
  return (c, next) => getKit().requirePermission(resource, action)(c, next);
}
