// Link and unlink sign-in methods on the account page (SPEC 17 flows 3 and 4, M6 S2).
// The rules live in ../sign-in-methods.ts; this file applies them through Better Auth.

import { isAPIError } from "better-auth/api";
import { ATPROTO_PROVIDER_ID } from "../atproto-config.ts";
import { MASTODON_PROVIDER_ID } from "../mastodon-config.ts";
import { canLink, readOutsideProviders } from "../outside-providers.ts";
import {
  decideUnlink,
  type LinkRefusalCode,
  linkableProviders,
  linkRefusalMessage,
  methodsRequired,
  PASSWORD_PROVIDER_ID,
  type SignInMethod,
  STALE_SESSION_MESSAGE,
  unlinkRefusal,
} from "../sign-in-methods.ts";
import type { BouncerAuth } from "../void-auth.ts";
import { AccountError, type AuthHeaders } from "./accounts.ts";
import { recordAudit } from "./audit.ts";
import { listMemberships, parseRoles } from "./principal.ts";
import {
  HANDLE_FIELD,
  INSTANCE_FIELD,
  type ProviderButton,
  withHandleRefusal,
  withInstanceRefusal,
} from "./outside-identity.ts";

/** Query parameter that marks a refused link on the account page. */
export const LINK_ERROR_PARAM = "link_error";
/** Query parameter with the refusal code; Better Auth's callback uses the same name. */
export const LINK_ERROR_CODE_PARAM = "error";

/** A refused link. The account page names the reason through its query (see linkErrorUrl). */
export class LinkRefused extends AccountError {
  override name = "LinkRefused";
  constructor(readonly code: LinkRefusalCode) {
    super("provider", linkRefusalMessage(code));
  }
}

/** The account page showing a refused link, keeping the invitation being accepted (D27). */
export function linkErrorUrl(invitationId: string | null, code: LinkRefusalCode): string {
  return accountUrl(invitationId, `${LINK_ERROR_PARAM}=1&${LINK_ERROR_CODE_PARAM}=${code}`);
}

export interface SignInMethodSummary extends SignInMethod {
  readonly label: string;
  /** Shown after the label: the DID for Bluesky, `<server>/<id>` for Mastodon, else nothing. */
  readonly detail: string | null;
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
      // A Bluesky identity is its DID and a Mastodon one its server and account id; showing
      // it tells two linked accounts apart.
      detail:
        method.providerId === ATPROTO_PROVIDER_ID || method.providerId === MASTODON_PROVIDER_ID
          ? (method.accountId ?? null)
          : null,
    })),
    linkable: linkableProviders(providers, methods).map(
      ({ id, label, needsHandle, instances }) => ({ id, label, needsHandle, instances }),
    ),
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
  input: {
    provider: string;
    invitationId: string | null;
    handle?: string | null;
    instance?: string | null;
  },
): Promise<{ url: string; headers: AuthHeaders }> {
  const provider = readOutsideProviders(env).find((p) => p.id === input.provider);
  if (provider === undefined || !canLink(provider)) {
    throw new LinkRefused("not_linkable");
  }
  const returnTo = accountUrl(input.invitationId, null);
  if (provider.needsHandle) {
    // Bluesky (atproto-plugin.ts): the same live-session and fresh-proof rules (D22).
    const result = await withLinkRefusals(() =>
      withHandleError(() =>
        auth.api.linkAtproto({
          body: {
            identifier: input.handle ?? "",
            callbackURL: returnTo,
            errorCallbackURL: accountUrl(input.invitationId, `${LINK_ERROR_PARAM}=1`),
          },
          headers,
          returnHeaders: true,
        }),
      ),
    );
    return { url: result.response.url, headers: result.headers };
  }
  if (provider.id === MASTODON_PROVIDER_ID) {
    // Mastodon (mastodon-plugin.ts): the same live-session and fresh-proof rules (D22).
    const result = await withLinkRefusals(() =>
      withInstanceError(() =>
        auth.api.linkMastodon({
          body: {
            instance: input.instance ?? "",
            callbackURL: returnTo,
            errorCallbackURL: accountUrl(input.invitationId, `${LINK_ERROR_PARAM}=1`),
          },
          headers,
          returnHeaders: true,
        }),
      ),
    );
    return { url: result.response.url, headers: result.headers };
  }
  const result = await withLinkRefusals(() =>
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
  await withUnlinkRefusals(() =>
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
  return accounts.map((account) => ({
    id: account.id,
    providerId: account.providerId,
    accountId: account.accountId,
  }));
}

/** A handle that could not be found is reported as such, not as a refused link. */
async function withHandleError<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await withHandleRefusal(run);
  } catch (error) {
    if (error instanceof AccountError && error.field === HANDLE_FIELD) {
      throw new LinkRefused("handle_not_found");
    }
    throw error;
  }
}

/** A Mastodon server that is not allowed or not reachable is reported as such. */
async function withInstanceError<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await withInstanceRefusal(run);
  } catch (error) {
    if (error instanceof AccountError && error.field === INSTANCE_FIELD) {
      throw new LinkRefused("instance_unavailable");
    }
    throw error;
  }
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

/** Better Auth's own refusals (4xx): a stale session, or its last-account guard. */
function isRefusal(
  error: unknown,
): error is { body?: { code?: string; message?: string }; message: string } {
  return isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500;
}

function isStaleSession(error: { body?: { code?: string } }): boolean {
  return error.body?.code === "SESSION_NOT_FRESH";
}

async function withUnlinkRefusals<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isRefusal(error)) throw error;
    throw new AccountError(
      "accountId",
      isStaleSession(error) ? STALE_SESSION_MESSAGE : (error.body?.message ?? error.message),
    );
  }
}

async function withLinkRefusals<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isRefusal(error)) throw error;
    throw new LinkRefused(isStaleSession(error) ? "session_not_fresh" : "link_refused");
  }
}
