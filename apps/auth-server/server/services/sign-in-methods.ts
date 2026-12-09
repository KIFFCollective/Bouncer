// Link and unlink sign-in methods on the account page (SPEC 17 flows 3 and 4, M6 S2).
// The rules live in ../sign-in-methods.ts; this file applies them through Better Auth.

import { isAPIError } from "better-auth/api";
import { canLink, readOutsideProviders } from "../outside-providers.ts";
import {
  decideUnlink,
  linkableProviders,
  methodsRequired,
  PASSWORD_PROVIDER_ID,
  type SignInMethod,
  unlinkRefusal,
} from "../sign-in-methods.ts";
import type { BouncerAuth } from "../void-auth.ts";
import { AccountError, type AuthHeaders } from "./accounts.ts";
import { recordAudit } from "./audit.ts";
import { listMemberships, parseRoles } from "./principal.ts";
import type { ProviderButton } from "./outside-identity.ts";

/** Query parameter Better Auth's callback sends people back to the account page with. */
export const LINK_ERROR_PARAM = "link_error";

export interface SignInMethodSummary extends SignInMethod {
  readonly label: string;
}

export interface SignInMethodsOverview {
  readonly methods: readonly SignInMethodSummary[];
  /** Providers the user may link now (D23). */
  readonly linkable: readonly ProviderButton[];
  /** Methods the user's roles need (D26). */
  readonly required: number;
}

/** The user's sign-in methods, what they may link, and how many their roles need. */
export async function getSignInMethods(
  auth: BouncerAuth,
  env: Record<string, unknown>,
  headers: Headers,
  userId: string,
): Promise<SignInMethodsOverview> {
  const providers = readOutsideProviders(env);
  const [methods, roles] = await Promise.all([listMethods(auth, headers), userRoles(auth, userId)]);
  const labels = new Map<string, string>(providers.map((p) => [p.id, p.label]));
  return {
    methods: methods.map((method) => ({
      ...method,
      label:
        method.providerId === PASSWORD_PROVIDER_ID
          ? "Email and password"
          : (labels.get(method.providerId) ?? method.providerId),
    })),
    linkable: linkableProviders(providers, methods).map(({ id, label }) => ({ id, label })),
    required: methodsRequired(roles),
  };
}

/**
 * Starts linking an outside identity to the signed-in user (flow 3) and returns the
 * provider's authorization URL. Better Auth needs the session to still be live when the
 * provider sends the person back, and the provider proves the identity afresh (D22). The
 * account row it creates writes the `identity.link` audit entry (auth-options.ts). An
 * identity already linked to another user is refused by Better Auth and by the unique
 * index on `account (providerId, accountId)` (D18).
 *
 * `returnTo` is the account page, with the invitation id when linking during an
 * invitation (D27).
 */
export async function startLink(
  auth: BouncerAuth,
  env: Record<string, unknown>,
  headers: Headers,
  input: { provider: string; invitationId: string | null },
): Promise<{ url: string; headers: AuthHeaders }> {
  const provider = readOutsideProviders(env).find((p) => p.id === input.provider);
  if (provider === undefined || !canLink(provider)) {
    throw new AccountError("provider", "That sign-in method cannot be linked.");
  }
  const returnTo = accountUrl(input.invitationId, null);
  const result = await withLinkErrors(() =>
    auth.api.linkSocialAccount({
      body: {
        provider: provider.id,
        callbackURL: returnTo,
        errorCallbackURL: accountUrl(input.invitationId, `${LINK_ERROR_PARAM}=1`),
        disableRedirect: true,
      },
      headers,
      returnHeaders: true,
    }),
  );
  const url = result.response.url;
  if (typeof url !== "string" || url === "") {
    throw new Error("sign-in-methods: Better Auth returned no authorization URL");
  }
  return { url, headers: result.headers };
}

/**
 * Removes one sign-in method (flow 4) after checking D22 and D26, then writes an
 * `identity.unlink` audit entry. Better Auth refuses unless the session is fresh (signed
 * in within the last day), so a stray old session cannot remove methods.
 *
 * Two removals racing in parallel could each see the other's method still present. The
 * window is one person's own two requests, and Better Auth still refuses the very last
 * account, so the guard is not made atomic.
 */
export async function unlink(
  auth: BouncerAuth,
  headers: Headers,
  userId: string,
  accountRowId: string,
): Promise<void> {
  const [methods, roles] = await Promise.all([listMethods(auth, headers), userRoles(auth, userId)]);
  const decision = decideUnlink(methods, accountRowId, roles);
  if (!decision.allowed) throw new AccountError("accountId", unlinkRefusal(decision.reason));
  await withLinkErrors(() =>
    auth.api.unlinkAccount({ body: { accountId: decision.method.id }, headers }),
  );
  await recordAudit({
    action: "identity.unlink",
    actorUserId: userId,
    orgId: null,
    targetId: decision.method.id,
    detail: { provider: decision.method.providerId },
  });
}

async function listMethods(auth: BouncerAuth, headers: Headers): Promise<SignInMethod[]> {
  const accounts = await auth.api.listUserAccounts({ headers });
  return accounts.map((account) => ({ id: account.id, providerId: account.providerId }));
}

/** Every role the user holds, in any organization (D26 applies across organizations). */
async function userRoles(auth: BouncerAuth, userId: string): Promise<string[]> {
  const memberships = await listMemberships(auth, userId);
  return memberships.flatMap((membership) => parseRoles(membership.role));
}

function accountUrl(invitationId: string | null, extra: string | null): string {
  const query = [
    ...(invitationId === null ? [] : [`invitation=${encodeURIComponent(invitationId)}`]),
    ...(extra === null ? [] : [extra]),
  ];
  return query.length === 0 ? "/account" : `/account?${query.join("&")}`;
}

async function withLinkErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500) {
      // Better Auth's own refusals: a stale session, or its last-account guard.
      const fresh = error.body?.code === "SESSION_NOT_FRESH";
      throw new AccountError(
        "accountId",
        fresh
          ? "Sign out and sign in again, then try once more. Changing sign-in methods needs a recent sign-in."
          : (error.body?.message ?? error.message),
      );
    }
    throw error;
  }
}
