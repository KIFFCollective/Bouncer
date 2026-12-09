// Sign-in with an outside identity (SPEC 17, M6 S1). Better Auth runs the OAuth flow and
// its callback; this file starts it with the server's rules applied, and lists the
// providers the pages may offer.

import { isAPIError } from "better-auth/api";
import { readOutsideProviders, canSignIn, invitationCookie } from "../outside-providers.ts";
import type { BouncerAuth } from "../void-auth.ts";
import { AccountError, type AuthHeaders } from "./accounts.ts";

/** Query parameter Better Auth's callback sends people back to the login page with. */
export const OUTSIDE_ERROR_PARAM = "outside_error";

/** Where people land after a refused or failed outside sign-in. Better Auth adds `error=`. */
const ERROR_URL = `/login?${OUTSIDE_ERROR_PARAM}=1`;

/** Shown when a Bluesky handle could not be resolved. Says nothing about Bouncer accounts. */
export const HANDLE_ERROR = "That Bluesky handle could not be found. Check it and try again.";

/** AccountError field for a handle the provider could not find; the pages show HANDLE_ERROR. */
export const HANDLE_FIELD = "handle";

export interface ProviderButton {
  readonly id: string;
  readonly label: string;
  /** Ask for a handle (Bluesky) before going to the provider. */
  readonly needsHandle: boolean;
}

/** The providers enabled for sign-in (D23), for the login and sign-up pages. */
export function signInProviders(env: Record<string, unknown>): ProviderButton[] {
  return readOutsideProviders(env)
    .filter(canSignIn)
    .map(({ id, label, needsHandle }) => ({ id, label, needsHandle }));
}

/**
 * Starts an outside sign-in and returns the provider's authorization URL, plus the
 * `Set-Cookie` headers that tie the callback to this browser.
 *
 * From the sign-up page (`signUp: true`) with an invitation id, the callback may create
 * the user (flow 2); the sign-up hook in auth-options.ts checks the invitation then. The
 * id travels in a short-lived cookie scoped to the callback (see INVITATION_COOKIE).
 * Otherwise only an already linked identity can sign in (flow 1), and any cookie left
 * over is cleared. An invitation id on a plain sign-in only picks the landing page, so
 * a person with an account can accept it after signing in (D27).
 */
export async function startOutsideSignIn(
  auth: BouncerAuth,
  env: Record<string, unknown>,
  request: Request,
  input: { provider: string; invitationId: string | null; signUp: boolean; handle?: string | null },
): Promise<{ url: string; headers: AuthHeaders }> {
  const headers = request.headers;
  const provider = readOutsideProviders(env).find((p) => p.id === input.provider);
  if (provider === undefined || !canSignIn(provider)) {
    throw new AccountError("provider", "That sign-in method is not available.");
  }
  const landing =
    input.invitationId === null
      ? "/account"
      : `/account?invitation=${encodeURIComponent(input.invitationId)}`;
  // Only flows started from the sign-up page with an invitation may create a user (D21).
  const invitation = input.signUp ? input.invitationId : null;
  const secure = new URL(request.url).protocol === "https:";
  if (provider.needsHandle) {
    // Bluesky: the person's handle picks their server (atproto-plugin.ts).
    const result = await withHandleRefusal(() =>
      auth.api.signInAtproto({
        body: {
          identifier: input.handle ?? "",
          callbackURL: landing,
          newUserCallbackURL: landing,
          errorCallbackURL: ERROR_URL,
          requestSignUp: invitation !== null,
        },
        headers,
        returnHeaders: true,
      }),
    );
    result.headers.append("set-cookie", invitationCookie(invitation, secure));
    return { url: result.response.url, headers: result.headers };
  }
  const result = await auth.api.signInSocial({
    body: {
      provider: provider.id,
      // The account page shows the invitation, to a new user (D21) or an existing one (D27).
      callbackURL: landing,
      newUserCallbackURL: landing,
      errorCallbackURL: ERROR_URL,
      disableRedirect: true,
      requestSignUp: invitation !== null,
    },
    headers,
    returnHeaders: true,
  });
  const url = result.response.url;
  if (typeof url !== "string" || url === "") {
    throw new Error("outside-identity: Better Auth returned no authorization URL");
  }
  result.headers.append("set-cookie", invitationCookie(invitation, secure));
  return { url, headers: result.headers };
}

/**
 * A handle that is malformed or cannot be resolved is the person's typing, not a refusal
 * (atproto-plugin.ts answers 400 for both).
 */
export async function withHandleRefusal<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isAPIError(error) && error.statusCode === 400) {
      throw new AccountError(HANDLE_FIELD, HANDLE_ERROR);
    }
    throw error;
  }
}
