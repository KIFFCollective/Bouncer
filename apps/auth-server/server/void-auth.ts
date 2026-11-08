import type { Auth } from "better-auth";
import type { buildAuthOptions } from "./auth-options.ts";

/** The Better Auth instance with this server's plugins, so `auth.api.*` is fully typed. */
export type BouncerAuth = Auth<ReturnType<typeof buildAuthOptions>>;

/**
 * Returns the Better Auth instance Void created for this request.
 *
 * WARNING: `__voidAuth` is an undocumented Void internal (Void 1.4.0). Void has no
 * public accessor yet: upstream issue void#661 (docs/ISSUES.md, TECH_STACK 8.1).
 * Every use goes through this one function so an upgrade breaks in one place, loudly.
 */
export function getAuth(c: { get(key: string): unknown }): BouncerAuth {
  const auth = c.get("__voidAuth");
  if (typeof auth !== "object" || auth === null || !("api" in auth) || !("handler" in auth)) {
    throw new Error(
      "void-auth: the request has no Better Auth instance under `__voidAuth`. " +
        "Void may have changed this internal; see docs/ISSUES.md (void#661).",
    );
  }
  return auth as BouncerAuth;
}
