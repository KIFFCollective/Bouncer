import { defineEnv, email, oneOf, string } from "void/env";

// Production values: `void secret put <NAME>` in apps/auth-server. Local values: `.env`.
// server/auth-settings.ts reads and checks these on every request.
export default defineEnv({
  /** Parent domain for the shared session cookie, for example `kiff.website`. Leave unset locally. */
  AUTH_COOKIE_DOMAIN: string().optional(),
  /** The first administrator. Signs up with AUTH_SETUP_TOKEN, then may create organizations. */
  AUTH_BOOTSTRAP_EMAIL: email().optional(),
  /**
   * One-time secret for creating the bootstrap administrator, at least 32 characters
   * (`openssl rand -base64 32`). Set it as a secret, sign up at /sign-up?setup, then remove it.
   */
  AUTH_SETUP_TOKEN: string().optional(),
  /** `invite` (default): only invited addresses may sign up. `open`: anyone may. */
  AUTH_SIGNUP_MODE: oneOf(["invite", "open"]).default("invite"),
  /**
   * The apps that accept this server's access tokens, as their origins, separated by
   * commas: for example `https://demo.kiff.website`. Each is a token audience (OAuth
   * `resource`) and must match the app's kit `audience`. Locally `http://localhost:5181`.
   */
  AUTH_OAUTH_RESOURCES: string().optional(),
});
