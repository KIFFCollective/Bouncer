import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { readForm, redirectWithAuthHeaders, withFormErrors } from "../server/page-helpers.ts";
import { AccountError, signIn } from "../server/services/accounts.ts";
import {
  LOGIN_ERROR_PARAM,
  signedOAuthQuery,
  signInForAuthorization,
} from "../server/services/oauth.ts";
import {
  HANDLE_FIELD,
  INSTANCE_FIELD,
  OUTSIDE_ERROR_PARAM,
  signInProviders,
  startOutsideSignIn,
} from "../server/services/outside-identity.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

const credentials = { email: z.email(), password: z.string().min(1).max(128) };

// The OAuth provider sends people here mid-authorization with a signed query
// (`...&sig=`). Then the form posts natively to `?authorize`, so the browser follows the
// final redirect to the client itself (Void's client fetch cannot follow it cross-origin).
// `?invitation=<id>`: a person who already has an account, sent here from an invitation
// link (D27). After signing in they land on the account page, which offers the invitation
// only if it is theirs. The id is not checked here, so the page reveals nothing about it.
export const loader = defineHandler((c) => {
  const oauthQuery = signedOAuthQuery(c.req.url);
  const invitationId = readInvitationId(c.req.query("invitation"));
  if (getUser() !== null && oauthQuery === null) return c.redirect(accountPage(invitationId));
  const params = new URL(c.req.url).searchParams;
  // Better Auth's callback adds `error=<code>`, which the page ignores: it shows one
  // message for every outside failure (SPEC 17 flow 2). The code cannot reveal whether an
  // account exists, because Better Auth never matches outside identities by email
  // (OUTSIDE_PLACEHOLDER_EMAIL).
  return {
    oauthQuery,
    failed: params.has(LOGIN_ERROR_PARAM),
    outsideFailed: params.has(OUTSIDE_ERROR_PARAM),
    // A Bluesky handle that could not be found: the person's typing, so said plainly.
    handleFailed: params.get(OUTSIDE_ERROR_PARAM) === HANDLE_FIELD,
    // A Mastodon server that is not allowed or not reachable.
    instanceFailed: params.get(OUTSIDE_ERROR_PARAM) === INSTANCE_FIELD,
    invitationId: oauthQuery === null ? invitationId : null,
    // Not offered during an OAuth authorization yet: the signed query would have to
    // survive the round trip through the outside provider. Email and password work there.
    providers: oauthQuery === null ? signInProviders(c.env as Record<string, unknown>) : [],
  };
});

export const actions = {
  default: defineHandler.withValidator({
    body: z.object({ ...credentials, invitationId: z.string().trim().max(200).default("") }),
  })(async (c, { body }) => {
    const { invitationId, ...input } = body;
    const headers = await withFormErrors(() => signIn(getAuth(c), c.req.raw.headers, input));
    return redirectWithAuthHeaders(accountPage(readInvitationId(invitationId)), headers);
  }),

  authorize: defineHandler(async (c) => {
    const body = await readForm(
      c,
      z.object({ ...credentials, oauthQuery: z.string().min(1).max(8192) }),
    );
    if (body === null) return c.redirect("/login", 303);
    const { oauthQuery, ...input } = body;
    try {
      const result = await signInForAuthorization(getAuth(c), c.req.raw, input, oauthQuery);
      return redirectWithAuthHeaders(result.next, result.headers);
    } catch (error) {
      if (!(error instanceof AccountError)) throw error;
      // Back to the form with the same signed query and a flag for the error message.
      return c.redirect(`/login?${oauthQuery}&${LOGIN_ERROR_PARAM}=1`, 303);
    }
  }),

  // Sign in with a linked outside identity (SPEC 17 flow 1). A native form post, so the
  // browser follows the redirect to the provider itself.
  outside: defineHandler(async (c) => {
    const body = await readForm(
      c,
      z.object({
        provider: z.string().min(1).max(32),
        invitationId: z.string().trim().max(200).default(""),
        handle: z.string().trim().max(300).default(""),
        instance: z.string().trim().max(253).default(""),
      }),
    );
    if (body === null) return c.redirect(`/login?${OUTSIDE_ERROR_PARAM}=1`, 303);
    try {
      const { url, headers } = await startOutsideSignIn(
        getAuth(c),
        c.env as Record<string, unknown>,
        c.req.raw,
        {
          provider: body.provider,
          invitationId: readInvitationId(body.invitationId),
          signUp: false,
          handle: body.handle,
          instance: body.instance,
        },
      );
      return redirectWithAuthHeaders(url, headers);
    } catch (error) {
      if (!(error instanceof AccountError)) throw error;
      const code =
        error.field === HANDLE_FIELD || error.field === INSTANCE_FIELD ? error.field : "1";
      const invitation = readInvitationId(body.invitationId);
      const keep = invitation === null ? "" : `&invitation=${encodeURIComponent(invitation)}`;
      return c.redirect(`/login?${OUTSIDE_ERROR_PARAM}=${code}${keep}`, 303);
    }
  }),
};

function readInvitationId(value: string | undefined): string | null {
  const id = (value ?? "").trim().slice(0, 200);
  return id === "" ? null : id;
}

function accountPage(invitationId: string | null): string {
  return invitationId === null
    ? "/account"
    : `/account?invitation=${encodeURIComponent(invitationId)}`;
}
