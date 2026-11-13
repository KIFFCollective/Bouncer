// Settings for Better Auth's API key plugin (`@better-auth/api-key`). Kept apart from
// auth-options.ts so services can share the config ids without importing the plugin.

import { API_KEY_PREFIX } from "@kiffcollective/bouncer-core";

/** User-owned keys. `default` is the config the plugin falls back to. */
export const USER_KEYS = "default";
/** Organization-owned keys. */
export const ORG_KEYS = "org";

/** Longest key lifetime anyone can choose, in days. */
export const MAX_KEY_DAYS = 365;

const shared = {
  // D16: every key starts with `bnc_`, which is how the kit tells it from a JWT.
  defaultPrefix: API_KEY_PREFIX,
  // User keys record the organization they act for in metadata. Off by default.
  enableMetadata: true,
  requireName: true,
  maximumNameLength: 64,
  keyExpiration: { maxExpiresIn: MAX_KEY_DAYS },
  // The plugin's default is 10 requests a day per key, far too few for scripts. Each
  // verification writes the key row (request count), one D1 write per request.
  // Tradeoff: correctness of the count over cost; `deferUpdates` would need a background
  // task handler. Revisit if key traffic grows.
  rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 1000 },
} as const;

export const apiKeyConfigurations = [
  { ...shared, configId: USER_KEYS, references: "user" as const },
  { ...shared, configId: ORG_KEYS, references: "organization" as const },
];

/** Better Auth's HTTP endpoints for keys. Disabled; see auth-options.ts. */
export const API_KEY_HTTP_PATHS = [
  "/api-key/create",
  "/api-key/get",
  "/api-key/update",
  "/api-key/delete",
  "/api-key/list",
  "/api-key/verify",
  "/api-key/delete-all-expired-api-keys",
];
