// Outside identity providers (SPEC 17, D23): explicit config, none enabled by default.
// Kept free of Better Auth imports so the rules are easy to unit test; auth-options.ts
// turns the registry into Better Auth's `socialProviders` and `genericOAuth` config.

import { AuthSettingsError, isPendingInvitation, normalizeEmail } from "./auth-settings.ts";
import { readMastodonInstances } from "./mastodon-config.ts";

/**
 * Built-in Better Auth providers, `atproto` (Bluesky and other Atmosphere accounts,
 * through Bouncer's own plugin, server/atproto-plugin.ts), `mastodon` (allowlisted
 * instances only, server/mastodon-plugin.ts), and `mock`, a local-only provider for smoke
 * tests.
 */
export const OUTSIDE_PROVIDER_IDS = ["google", "github", "atproto", "mastodon", "mock"] as const;
export type OutsideProviderId = (typeof OUTSIDE_PROVIDER_IDS)[number];

/** D23: what a provider may be used for. Linking itself arrives in M6 S2. */
export type OutsideProviderMode = "signin" | "link" | "both";

export interface OutsideProvider {
  readonly id: OutsideProviderId;
  readonly mode: OutsideProviderMode;
  /** Shown on buttons. */
  readonly label: string;
  /** Never log it. */
  readonly clientId: string;
  /** Never log it. */
  readonly clientSecret: string;
  /**
   * Only for `mock`, the origin of the local mock authorization server, and for `atproto`
   * when the smoke test's mock Atmosphere network is on (AUTH_ATPROTO_MOCK_URL).
   */
  readonly baseUrl: string | null;
  /** The person types an account name (a Bluesky handle) before going to the provider. */
  readonly needsHandle: boolean;
  /** Mastodon only: the allowlisted instance hosts (D28). Empty for the others. */
  readonly instances: readonly string[];
}

const LABELS: Record<OutsideProviderId, string> = {
  google: "Google",
  github: "GitHub",
  atproto: "Bluesky",
  mastodon: "Mastodon",
  mock: "Mock provider (local testing)",
};

/** The fixed client the smoke test's mock server accepts. Not a secret. */
export const MOCK_CLIENT = { clientId: "bouncer-smoke", clientSecret: "bouncer-smoke" } as const;

/**
 * Reads `AUTH_OUTSIDE_PROVIDERS`, a comma separated list of `id` or `id:mode`, for example
 * `google,github:signin`. The mode defaults to `both`. Each listed provider must have its
 * credentials set (`AUTH_GOOGLE_CLIENT_ID` and `AUTH_GOOGLE_CLIENT_SECRET`, and the same
 * for GitHub). `mock` needs `AUTH_MOCK_PROVIDER_URL`, which must be a localhost origin, so
 * it can never be turned on against a real network. A bad entry throws: fail closed.
 */
export function readOutsideProviders(env: Record<string, unknown>): OutsideProvider[] {
  const list = typeof env.AUTH_OUTSIDE_PROVIDERS === "string" ? env.AUTH_OUTSIDE_PROVIDERS : "";
  const result: OutsideProvider[] = [];
  for (const item of list.split(",")) {
    const entry = item.trim().toLowerCase();
    if (entry === "") continue;
    const [rawId = "", rawMode = "both", ...rest] = entry.split(":");
    const id = OUTSIDE_PROVIDER_IDS.find((known) => known === rawId);
    if (id === undefined || rest.length > 0) {
      throw new AuthSettingsError(
        `AUTH_OUTSIDE_PROVIDERS entries must be one of ${OUTSIDE_PROVIDER_IDS.join(", ")}, ` +
          `optionally with :signin, :link or :both, got "${entry}"`,
      );
    }
    if (rawMode !== "signin" && rawMode !== "link" && rawMode !== "both") {
      throw new AuthSettingsError(
        `AUTH_OUTSIDE_PROVIDERS mode must be signin, link or both, got "${rawMode}"`,
      );
    }
    if (result.some((provider) => provider.id === id)) {
      throw new AuthSettingsError(`AUTH_OUTSIDE_PROVIDERS lists "${id}" twice`);
    }
    const credentials = readCredentials(id, env);
    result.push({
      id,
      mode: rawMode,
      label: LABELS[id],
      needsHandle: id === "atproto",
      instances:
        id === "mastodon"
          ? readMastodonInstances(env.AUTH_MASTODON_INSTANCES, credentials.baseUrl !== null)
          : [],
      ...credentials,
    });
  }
  return result;
}

function readCredentials(
  id: OutsideProviderId,
  env: Record<string, unknown>,
): { clientId: string; clientSecret: string; baseUrl: string | null } {
  if (id === "mock") {
    return {
      ...MOCK_CLIENT,
      baseUrl: readMockUrl(env.AUTH_MOCK_PROVIDER_URL, "mock", "AUTH_MOCK_PROVIDER_URL", 5190),
    };
  }
  if (id === "atproto") {
    // atproto has no client secret: a public https origin signs its requests with
    // AUTH_ATPROTO_PRIVATE_KEY, read with the request's origin (atproto-config.ts).
    const mockUrl = readString(env.AUTH_ATPROTO_MOCK_URL);
    return {
      clientId: "",
      clientSecret: "",
      baseUrl:
        mockUrl === null ? null : readMockUrl(mockUrl, "atproto", "AUTH_ATPROTO_MOCK_URL", 5191),
    };
  }
  if (id === "mastodon") {
    // Each instance gets its own app at runtime (mastodon-plugin.ts), so there is no
    // client id or secret to set. The allowlist is read with the provider (D28).
    const mockUrl = readString(env.AUTH_MASTODON_MOCK_URL);
    return {
      clientId: "",
      clientSecret: "",
      baseUrl:
        mockUrl === null ? null : readMockUrl(mockUrl, "mastodon", "AUTH_MASTODON_MOCK_URL", 5192),
    };
  }
  const prefix = `AUTH_${id.toUpperCase()}`;
  const clientId = readString(env[`${prefix}_CLIENT_ID`]);
  const clientSecret = readString(env[`${prefix}_CLIENT_SECRET`]);
  if (clientId === null || clientSecret === null) {
    // The message names the settings, never their values.
    throw new AuthSettingsError(
      `AUTH_OUTSIDE_PROVIDERS lists "${id}", so ${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET must be set`,
    );
  }
  return { clientId, clientSecret, baseUrl: null };
}

function readMockUrl(value: unknown, id: string, setting: string, port: number): string {
  const text = readString(value);
  let url: URL | null = null;
  try {
    url = text === null ? null : new URL(text);
  } catch {
    url = null;
  }
  const local = url !== null && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url === null || !local || url.origin !== text) {
    throw new AuthSettingsError(
      `AUTH_OUTSIDE_PROVIDERS lists ${id}, so ${setting} must be a localhost origin ` +
        `such as http://localhost:${port}`,
    );
  }
  return url.origin;
}

function readString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function canSignIn(provider: OutsideProvider): boolean {
  return provider.mode === "signin" || provider.mode === "both";
}

export function canLink(provider: OutsideProvider): boolean {
  return provider.mode === "link" || provider.mode === "both";
}

/**
 * The email Better Auth sees for every outside identity, whatever the provider returned.
 *
 * Better Auth looks up an unknown outside identity by its email before creating a user,
 * and refuses or links on a match. Replacing the email means that lookup never matches a
 * real user, so a provider's email can never select, link or reveal an account (D18,
 * D20). The `.invalid` top level domain is reserved and never delivers (RFC 2606). The
 * sign-up hook replaces it with the invitation's address before any user row is written.
 */
export const OUTSIDE_PLACEHOLDER_EMAIL = "outside-identity@bouncer.invalid";

/** Better Auth's OAuth callback paths, where an outside identity's user is created. */
export const OUTSIDE_CALLBACK_PATHS: ReadonlySet<string> = new Set([
  "/callback/:id",
  "/oauth2/callback/:providerId",
  "/atproto/callback",
  "/mastodon/callback",
]);

/**
 * Cookie that carries the invitation id from the sign-up page to the OAuth callback.
 *
 * Better Auth can carry extra data in its OAuth state (`additionalData`, read back with
 * `getOAuthState()`), but under Void's dev server the hook read null on the callback
 * (DECISIONS 2026-12-01), so Bouncer does not depend on it. The cookie is HttpOnly, sent
 * only to the callback path, and lasts as long as Better Auth's OAuth state (ten
 * minutes). Holding the opaque id is the proof, as on the email sign-up form.
 */
export const INVITATION_COOKIE = "bouncer_outside_invitation";
const INVITATION_COOKIE_PATH = "/api/auth/";
const INVITATION_COOKIE_SECONDS = 600;

/** `Set-Cookie` value carrying an invitation id, or clearing it when `id` is null. */
export function invitationCookie(id: string | null, secure: boolean): string {
  const attributes = [
    `Path=${INVITATION_COOKIE_PATH}`,
    "HttpOnly",
    // Lax: the provider's redirect back to the callback is a top-level GET.
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
    `Max-Age=${id === null ? 0 : INVITATION_COOKIE_SECONDS}`,
  ];
  return [`${INVITATION_COOKIE}=${id === null ? "" : encodeURIComponent(id)}`, ...attributes].join(
    "; ",
  );
}

/** The invitation id from a `Cookie` header, or null. */
export function readInvitationCookie(header: string | null): string | null {
  if (header === null) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1 || part.slice(0, separator).trim() !== INVITATION_COOKIE) continue;
    let value: string;
    try {
      value = decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
    return value === "" || value.length > 200 ? null : value;
  }
  return null;
}

/**
 * Cookie that carries the signed authorization query from the login page through an
 * outside provider's round trip, so an OAuth authorization can continue with an outside
 * identity (Paparazzi P3, B4).
 *
 * Better Auth's own route for this is to pass `oauth_query` in the sign-in body and let
 * its callback continue the authorization, but that path reads the request-scoped OAuth
 * state, which under Void read null on a callback once (DECISIONS 2026-12-01, the same
 * reason the invitation id travels in a cookie). This cookie is the same answer: it is
 * HttpOnly, lasts ten minutes as the signed query does, and is sent only to `/login`.
 *
 * The query is not secret — the login page held it in its own URL — and the resume
 * redirect only ever feeds the public authorize endpoint, so an altered cookie gives an
 * attacker nothing they could not get by visiting that endpoint directly.
 */
export const OAUTH_RESUME_COOKIE = "bouncer_oauth_resume";
const OAUTH_RESUME_COOKIE_PATH = "/login";
const OAUTH_RESUME_COOKIE_SECONDS = 600;

/** Where a completed outside sign-in lands to continue the authorization. */
export const OAUTH_RESUME_URL = "/login?resume=1";

/** `Set-Cookie` value carrying the query, or clearing it when `query` is null. */
export function oauthResumeCookie(query: string | null, secure: boolean): string {
  const attributes = [
    `Path=${OAUTH_RESUME_COOKIE_PATH}`,
    "HttpOnly",
    // Lax: the provider's redirect back is a top-level GET.
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
    `Max-Age=${query === null ? 0 : OAUTH_RESUME_COOKIE_SECONDS}`,
  ];
  return [
    `${OAUTH_RESUME_COOKIE}=${query === null ? "" : encodeURIComponent(query)}`,
    ...attributes,
  ].join("; ");
}

/** The stashed query from a `Cookie` header, or null. */
export function readOauthResumeCookie(header: string | null): string | null {
  if (header === null) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1 || part.slice(0, separator).trim() !== OAUTH_RESUME_COOKIE) continue;
    let value: string;
    try {
      value = decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
    return value === "" || value.length > 8192 ? null : value;
  }
  return null;
}

export interface OutsideInvitation {
  readonly email: string;
  readonly status: string;
  readonly expiresAt: Date | string;
}

export type OutsideSignUpDecision =
  | { readonly allowed: false }
  | { readonly allowed: true; readonly email: string };

/**
 * Whether an unknown outside identity may create a user (D21, flow 2).
 *
 * Only a pending, unexpired invitation allows it, in every sign-up mode: an unknown
 * outside identity never creates a user by itself. The new user takes the invitation's
 * address, never the provider's. The bootstrap address is refused, because it may only
 * sign up with the setup token. An address that already has an account is refused too;
 * that person signs in and accepts the invitation instead (D27, M6 S2).
 *
 * The email is not marked verified: D21 says outside identities never mark it verified.
 */
export function decideOutsideSignUp(
  invitation: OutsideInvitation | null,
  context: { readonly bootstrapEmail: string | null; readonly emailTaken: boolean },
  now: Date,
): OutsideSignUpDecision {
  if (invitation === null || !isPendingInvitation(invitation, now)) return { allowed: false };
  const email = normalizeEmail(invitation.email);
  if (context.bootstrapEmail !== null && email === context.bootstrapEmail)
    return { allowed: false };
  if (context.emailTaken) return { allowed: false };
  return { allowed: true, email };
}

/** Clears upstream tokens from an account write, so they are never stored (D24). */
export function withoutUpstreamTokens<T extends Record<string, unknown>>(account: T): T {
  const cleared: Record<string, unknown> = { ...account };
  for (const field of ["accessToken", "refreshToken", "idToken"]) {
    if (field in cleared) cleared[field] = null;
  }
  return cleared as T;
}
