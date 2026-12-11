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
   * The apps that accept this server's access tokens, separated by commas. Each entry is an
   * app's origin (for example `https://demo.kiff.website`), or `appid=origin` to also give
   * that audience the app's own manifest scopes as its allowlist (D49), for example
   * `demo=https://demo.kiff.website`. Each entry is a token audience (OAuth `resource`) and
   * must match the app's kit `audience`. Locally `http://localhost:5181`.
   */
  AUTH_OAUTH_RESOURCES: string().optional(),
  /**
   * `public` opens dynamic client registration (RFC 7591) for public native clients:
   * PKCE, no secret, loopback or private-use redirect URIs, consent always shown,
   * rate limited (D54). `off` (the default) keeps registration an administrator's page
   * action. Needed for MCP clients (Paparazzi P3).
   */
  AUTH_OAUTH_DCR: oneOf(["public", "off"]).default("off"),
  /**
   * Outside identity providers people may sign in with (SPEC 17, D23), separated by
   * commas: `google`, `github`, `atproto` (Bluesky), `mastodon` (needs AUTH_MASTODON_INSTANCES) or
   * `mock` (local smoke tests only). Each may end in `:signin`, `:link` or `:both` (the default). None by default. Server/outside-providers.ts
   * reads and checks it.
   */
  AUTH_OUTSIDE_PROVIDERS: string().optional(),
  /** Google OAuth client. Redirect URI: `<auth origin>/api/auth/callback/google`. */
  AUTH_GOOGLE_CLIENT_ID: string().optional(),
  AUTH_GOOGLE_CLIENT_SECRET: string().optional(),
  /** GitHub OAuth app. Callback URL: `<auth origin>/api/auth/callback/github`. */
  AUTH_GITHUB_CLIENT_ID: string().optional(),
  AUTH_GITHUB_CLIENT_SECRET: string().optional(),
  /**
   * Bluesky (atproto) client key: an ES256 private JWK with a `kid`, or a JSON array of them
   * while rotating. Needed on a public origin; local development uses a loopback client.
   * Make one with `pnpm run secrets gen-jwk AUTH_ATPROTO_PRIVATE_KEY`.
   */
  AUTH_ATPROTO_PRIVATE_KEY: string().optional(),
  /**
   * The Mastodon servers people may sign in with, as host names separated by commas, for
   * example `mastodon.social` (D28). Empty by default; `mastodon` in AUTH_OUTSIDE_PROVIDERS
   * needs at least one. Needs Mastodon 4.3.0 or later. No client id or secret: Bouncer
   * registers its own app on each server the first time it is used.
   */
  AUTH_MASTODON_INSTANCES: string().optional(),
  /** The smoke test's mock Mastodon servers, a localhost origin such as `http://localhost:5192`. */
  AUTH_MASTODON_MOCK_URL: string().optional(),
  /** The smoke test's mock Atmosphere network, a localhost origin such as `http://localhost:5191`. */
  AUTH_ATPROTO_MOCK_URL: string().optional(),
  /** The smoke test's mock provider, a localhost origin such as `http://localhost:5190`. */
  AUTH_MOCK_PROVIDER_URL: string().optional(),
});
