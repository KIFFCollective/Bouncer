// Sign-in with an outside identity (SPEC 17, M6 S1). Better Auth runs the OAuth flow and
// its callback; this file starts it with the server's rules applied, and lists the
// providers the pages may offer.

import { readOutsideProviders, canSignIn, invitationCookie } from "../outside-providers.ts";
import type { BouncerAuth } from "../void-auth.ts";
import { AccountError, type AuthHeaders } from "./accounts.ts";

/** Query parameter Better Auth's callback sends people back to the login page with. */
export const OUTSIDE_ERROR_PARAM = "outside_error";

/** Where people land after a refused or failed outside sign-in. Better Auth adds `error=`. */
const ERROR_URL = `/login?${OUTSIDE_ERROR_PARAM}=1`;

export interface ProviderButton {
  readonly id: string;
  readonly label: string;
}

/** The providers enabled for sign-in (D23), for the login and sign-up pages. */
export function signInProviders(env: Record<string, unknown>): ProviderButton[] {
  return readOutsideProviders(env)
    .filter(canSignIn)
    .map(({ id, label }) => ({ id, label }));
}

/**
 * Starts an outside sign-in and returns the provider's authorization URL, plus the
 * `Set-Cookie` headers that tie the callback to this browser.
 *
 * With an invitation id, the callback may create the user (flow 2); the sign-up hook in
 * auth-options.ts checks the invitation then. Without one, only an already linked
 * identity can sign in (flow 1). The id travels in a short-lived cookie scoped to the
 * callback (see INVITATION_COOKIE); a sign-in without one clears any left over.
 */
export async function startOutsideSignIn(
  auth: BouncerAuth,
  env: Record<string, unknown>,
  request: Request,
  input: { provider: string; invitationId: string | null },
): Promise<{ url: string; headers: AuthHeaders }> {
  const headers = request.headers;
  const provider = readOutsideProviders(env).find((p) => p.id === input.provider);
  if (provider === undefined || !canSignIn(provider)) {
    throw new AccountError("provider", "That sign-in method is not available.");
  }
  const invitation = input.invitationId;
  const result = await auth.api.signInSocial({
    body: {
      provider: provider.id,
      // A new user may have an invitation waiting, so the account page shows it (D21).
      callbackURL: "/account",
      newUserCallbackURL:
        invitation === null ? "/account" : `/account?invitation=${encodeURIComponent(invitation)}`,
      errorCallbackURL: ERROR_URL,
      disableRedirect: true,
      // Only flows started with an invitation may create a user (D21).
      requestSignUp: invitation !== null,
    },
    headers,
    returnHeaders: true,
  });
  const url = result.response.url;
  if (typeof url !== "string" || url === "") {
    throw new Error("outside-identity: Better Auth returned no authorization URL");
  }
  const secure = new URL(request.url).protocol === "https:";
  result.headers.append("set-cookie", invitationCookie(invitation, secure));
  return { url, headers: result.headers };
}
