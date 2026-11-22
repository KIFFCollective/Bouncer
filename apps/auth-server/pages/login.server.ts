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
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

const credentials = { email: z.email(), password: z.string().min(1).max(128) };

// The OAuth provider sends people here mid-authorization with a signed query
// (`...&sig=`). Then the form posts natively to `?authorize`, so the browser follows the
// final redirect to the client itself (Void's client fetch cannot follow it cross-origin).
export const loader = defineHandler((c) => {
  const oauthQuery = signedOAuthQuery(c.req.url);
  if (getUser() !== null && oauthQuery === null) return c.redirect("/account");
  return {
    oauthQuery,
    failed: new URL(c.req.url).searchParams.has(LOGIN_ERROR_PARAM),
  };
});

export const actions = {
  default: defineHandler.withValidator({ body: z.object(credentials) })(async (c, { body }) => {
    const headers = await withFormErrors(() => signIn(getAuth(c), c.req.raw.headers, body));
    return redirectWithAuthHeaders("/account", headers);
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
};
