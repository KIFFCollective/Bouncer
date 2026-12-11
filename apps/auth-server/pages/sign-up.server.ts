import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { readForm, redirectWithAuthHeaders, withFormErrors } from "../server/page-helpers.ts";
import { AccountError, signUp } from "../server/services/accounts.ts";
import {
  HANDLE_FIELD,
  INSTANCE_FIELD,
  OUTSIDE_ERROR_PARAM,
  signInProviders,
  startOutsideSignIn,
} from "../server/services/outside-identity.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

// Invitation links look like /sign-up?invitation=<id>. The id is checked at sign-up, not
// here, so this page never reveals whether an id is valid. /sign-up?setup shows the setup
// token field for the bootstrap administrator; the token itself never goes in the URL.
export const loader = defineHandler((c) => {
  const invitationId = (c.req.query("invitation") ?? "").slice(0, 200);
  if (getUser() !== null) {
    // Signed in already: the account page offers the invitation, if it is theirs (D27).
    return c.redirect(
      invitationId === "" ? "/account" : `/account?invitation=${encodeURIComponent(invitationId)}`,
    );
  }
  return {
    invitationId,
    setup: c.req.query("setup") !== undefined,
    // Outside sign-up needs an invitation (D21), so the buttons only show with one.
    providers: invitationId === "" ? [] : signInProviders(c.env as Record<string, unknown>),
    handleFailed: c.req.query(OUTSIDE_ERROR_PARAM) === HANDLE_FIELD,
    instanceFailed: c.req.query(OUTSIDE_ERROR_PARAM) === INSTANCE_FIELD,
  };
});

export const actions = {
  default: defineHandler.withValidator({
    body: z.object({
      name: z.string().trim().min(1).max(100),
      email: z.email(),
      // Better Auth's own minimum is 8; the maximum stops very long hashing work.
      password: z.string().min(8).max(128),
      invitationId: z.string().trim().max(200).default(""),
      setupToken: z.string().trim().max(512).default(""),
    }),
  })(async (c, { body }) => {
    const input = {
      ...body,
      invitationId: body.invitationId === "" ? null : body.invitationId,
      setupToken: body.setupToken === "" ? null : body.setupToken,
    };
    const headers = await withFormErrors(() => signUp(getAuth(c), c.req.raw.headers, input));
    return redirectWithAuthHeaders("/account", headers);
  }),

  // Accept an invitation with an outside identity (SPEC 17 flow 2). A native form post,
  // so the browser follows the redirect to the provider itself.
  outside: defineHandler(async (c) => {
    const body = await readForm(
      c,
      z.object({
        provider: z.string().min(1).max(32),
        invitationId: z.string().trim().min(1).max(200),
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
        { ...body, signUp: true },
      );
      return redirectWithAuthHeaders(url, headers);
    } catch (error) {
      if (!(error instanceof AccountError)) throw error;
      if (error.field === HANDLE_FIELD || error.field === INSTANCE_FIELD) {
        // Back to the invitation, so the person can correct the handle or try again.
        const invitation = encodeURIComponent(body.invitationId);
        return c.redirect(
          `/sign-up?invitation=${invitation}&${OUTSIDE_ERROR_PARAM}=${error.field}`,
          303,
        );
      }
      return c.redirect(`/login?${OUTSIDE_ERROR_PARAM}=1`, 303);
    }
  }),
};
