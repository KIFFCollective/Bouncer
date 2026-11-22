// Deployment settings for the auth server, read from the Worker env, plus the plain
// rules that use them. Kept free of Better Auth imports so it is easy to unit test.

export type SignUpMode = "invite" | "open";

export interface AuthSettings {
  /** Parent domain for the shared session cookie, for example `kiff.website`. Null in local dev. */
  readonly cookieDomain: string | null;
  /** The first administrator. May always sign up and is the only user who may create organizations. */
  readonly bootstrapEmail: string | null;
  readonly signUpMode: SignUpMode;
  /**
   * One-time secret the bootstrap administrator presents to create their account. Null
   * means the bootstrap account cannot be created. Never log it.
   */
  readonly setupToken: string | null;
  /**
   * Apps that accept access tokens, as origins. Each is an OAuth `resource` and the `aud`
   * of tokens issued for it (SPEC 9, rule 3).
   */
  readonly oauthResources: readonly string[];
}

/** Long enough that guessing is hopeless; `openssl rand -base64 32` gives 44 characters. */
export const MIN_SETUP_TOKEN_LENGTH = 32;

export class AuthSettingsError extends Error {
  override name = "AuthSettingsError";
}

// A bare hostname with at least one dot: no scheme, port, path or leading dot.
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Reads and checks settings once per request. A bad value throws, so the server fails closed. */
export function readAuthSettings(env: Record<string, unknown>): AuthSettings {
  return {
    cookieDomain: readCookieDomain(env.AUTH_COOKIE_DOMAIN),
    bootstrapEmail: readOptionalString(env.AUTH_BOOTSTRAP_EMAIL)?.toLowerCase() ?? null,
    signUpMode: readSignUpMode(env.AUTH_SIGNUP_MODE),
    setupToken: readSetupToken(env.AUTH_SETUP_TOKEN),
    oauthResources: readOAuthResources(env.AUTH_OAUTH_RESOURCES),
  };
}

/**
 * Bare origins only, so an app's audience is unambiguous. `http` only for localhost, the
 * same rule the OAuth provider applies to redirect URIs.
 */
function readOAuthResources(value: unknown): string[] {
  const list = readOptionalString(value);
  if (list === null) return [];
  const result: string[] = [];
  for (const item of list.split(",")) {
    const entry = item.trim();
    if (entry === "") continue;
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new AuthSettingsError(`AUTH_OAUTH_RESOURCES entries must be origins, got "${entry}"`);
    }
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (
      url.origin !== entry ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    ) {
      throw new AuthSettingsError(
        `AUTH_OAUTH_RESOURCES entries must be https origins with no path, got "${entry}"`,
      );
    }
    if (!result.includes(entry)) result.push(entry);
  }
  return result;
}

function readOptionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function readCookieDomain(value: unknown): string | null {
  const domain = readOptionalString(value)?.toLowerCase() ?? null;
  if (domain !== null && !HOSTNAME.test(domain)) {
    throw new AuthSettingsError(
      `AUTH_COOKIE_DOMAIN must be a bare domain such as "example.com", got "${domain}"`,
    );
  }
  return domain;
}

function readSignUpMode(value: unknown): SignUpMode {
  const mode = readOptionalString(value) ?? "invite";
  if (mode !== "invite" && mode !== "open") {
    throw new AuthSettingsError(`AUTH_SIGNUP_MODE must be "invite" or "open", got "${mode}"`);
  }
  return mode;
}

function readSetupToken(value: unknown): string | null {
  const token = readOptionalString(value);
  if (token !== null && token.length < MIN_SETUP_TOKEN_LENGTH) {
    // The message must not include the value.
    throw new AuthSettingsError(
      `AUTH_SETUP_TOKEN must be at least ${MIN_SETUP_TOKEN_LENGTH} characters`,
    );
  }
  return token;
}

/** Request header carrying the setup token from the sign-up form. */
export const SETUP_TOKEN_HEADER = "x-bouncer-setup-token";

/**
 * Compares a presented setup token with the configured one in constant time. Both are
 * hashed first, so the comparison does not leak the length either.
 */
export async function setupTokenMatches(
  presented: string | null,
  expected: string | null,
): Promise<boolean> {
  if (presented === null || expected === null) return false;
  const [a, b] = await Promise.all([sha256(presented), sha256(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0;
}

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Request header carrying the invitation id from an invitation link. The sign-up page sets
 * it. A direct call to the sign-up endpoint may set it too, which is fine: holding the
 * opaque id is the proof, not the route it came through.
 */
export const INVITATION_HEADER = "x-bouncer-invitation";

export interface InvitationRecord {
  readonly email: string;
  readonly status: string;
  readonly expiresAt: Date | string;
}

export type SignUpDecision =
  | { readonly allowed: false }
  | { readonly allowed: true; readonly emailVerified: boolean };

/**
 * Who may create an account, and whether their email counts as verified (SPEC 8).
 *
 * No email is sent yet (DECISIONS 2026-11-08), so an invitation link stands in for email
 * verification: the administrator shares the link, and holding a pending, unexpired
 * invitation id for this exact address proves the person is the invitee. Knowing that an
 * address was invited is not enough, which stops someone claiming an invitee's account.
 *
 * The bootstrap administrator gets organization powers from their address alone, so that
 * address may only sign up with the setup token (AUTH_SETUP_TOKEN), in every mode. The
 * token then counts as proof of the address. It is one-time because emails are unique:
 * once the account exists the token unlocks nothing, and the operator removes it.
 */
export function decideSignUp(
  email: string,
  settings: AuthSettings,
  evidence: { readonly invitation: InvitationRecord | null; readonly setupTokenValid: boolean },
  now: Date,
): SignUpDecision {
  const address = normalizeEmail(email);
  if (settings.bootstrapEmail !== null && address === settings.bootstrapEmail) {
    return evidence.setupTokenValid ? { allowed: true, emailVerified: true } : { allowed: false };
  }
  const { invitation } = evidence;
  if (
    invitation !== null &&
    isPendingInvitation(invitation, now) &&
    normalizeEmail(invitation.email) === address
  ) {
    return { allowed: true, emailVerified: true };
  }
  if (settings.signUpMode === "open") return { allowed: true, emailVerified: false };
  return { allowed: false };
}

/** Organizations are created centrally, so only the bootstrap administrator may create them. */
export function canCreateOrganization(email: string, settings: AuthSettings): boolean {
  return settings.bootstrapEmail !== null && normalizeEmail(email) === settings.bootstrapEmail;
}

/**
 * Origins allowed to send cookie-authenticated writes to the auth server. With a cookie
 * domain, every subdomain is a trusted first-party app (SPEC D1).
 */
export function trustedOriginsFor(settings: AuthSettings, requestOrigin: string): string[] {
  if (settings.cookieDomain === null) return [requestOrigin];
  return [requestOrigin, `https://${settings.cookieDomain}`, `https://*.${settings.cookieDomain}`];
}

/** True when an invitation row is still usable at `now`. */
export function isPendingInvitation(
  invitation: { status: string; expiresAt: Date | string },
  now: Date,
): boolean {
  return (
    invitation.status === "pending" && new Date(invitation.expiresAt).getTime() > now.getTime()
  );
}
