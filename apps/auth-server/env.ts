import { defineEnv, email, oneOf, string } from "void/env";

// Production values: `void secret put <NAME>` in apps/auth-server. Local values: `.env`.
// server/auth-settings.ts reads and checks these on every request.
export default defineEnv({
  /** Parent domain for the shared session cookie, for example `kiff.website`. Leave unset locally. */
  AUTH_COOKIE_DOMAIN: string().optional(),
  /** The first administrator. May always sign up and create organizations. */
  AUTH_BOOTSTRAP_EMAIL: email().optional(),
  /** `invite` (default): only invited addresses may sign up. `open`: anyone may. */
  AUTH_SIGNUP_MODE: oneOf(["invite", "open"]).default("invite"),
});
