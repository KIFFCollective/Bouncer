// Deployment settings for the auth server, read from the Worker env, plus the plain
// rules that use them. Kept free of Better Auth imports so it is easy to unit test.

export type SignUpMode = "invite" | "open";

export interface AuthSettings {
  /** Parent domain for the shared session cookie, for example `kiff.website`. Null in local dev. */
  readonly cookieDomain: string | null;
  /** The first administrator. May always sign up and is the only user who may create organizations. */
  readonly bootstrapEmail: string | null;
  readonly signUpMode: SignUpMode;
}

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
  };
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
 * TRADEOFF: the bootstrap administrator is also marked verified with no proof. Whoever
 * signs up first with AUTH_BOOTSTRAP_EMAIL becomes the administrator, so the operator
 * must sign up right after the first deploy. A one-time setup secret would close this,
 * at the cost of one more secret to manage.
 */
export function decideSignUp(
  email: string,
  settings: AuthSettings,
  invitation: InvitationRecord | null,
  now: Date,
): SignUpDecision {
  const address = normalizeEmail(email);
  if (
    invitation !== null &&
    isPendingInvitation(invitation, now) &&
    normalizeEmail(invitation.email) === address
  ) {
    return { allowed: true, emailVerified: true };
  }
  if (settings.bootstrapEmail !== null && address === settings.bootstrapEmail) {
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
