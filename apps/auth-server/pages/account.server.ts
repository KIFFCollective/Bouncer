import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { canCreateOrganization, readAuthSettings } from "../server/auth-settings.ts";
import { readForm, redirectWithAuthHeaders, withFormErrors } from "../server/page-helpers.ts";
import {
  AccountError,
  acceptInvitation,
  createOrganization,
  getAccountOverview,
  inviteMember,
  signOut,
} from "../server/services/accounts.ts";
import {
  getSignInMethods,
  LINK_ERROR_CODE_PARAM,
  LINK_ERROR_PARAM,
  LinkRefused,
  linkErrorUrl,
  startLink,
  unlink,
} from "../server/services/sign-in-methods.ts";
import { linkRefusalMessage } from "../server/sign-in-methods.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

export const loader = defineHandler(async (c) => {
  const user = getUser();
  if (user === null) return c.redirect("/login");
  // `?invitation=<id>`: an invitation link opened while signed in, or the landing page
  // after a first sign-in with an outside identity (SPEC 17 flow 2).
  const invitationId = (c.req.query("invitation") ?? "").trim().slice(0, 200);
  const overview = await getAccountOverview(
    getAuth(c),
    c.req.raw.headers,
    user,
    invitationId === "" ? null : invitationId,
  );
  const env = c.env as Record<string, unknown>;
  const settings = readAuthSettings(env);
  const signInMethods = await getSignInMethods(getAuth(c), env, c.req.raw.headers, user.id);
  return {
    ...overview,
    invitationId: invitationId === "" ? null : invitationId,
    signInMethods,
    // A refused link: the link action or Better Auth's callback adds `error=<code>`. Only
    // known codes get their own message; the query text itself is never shown.
    linkError:
      c.req.query(LINK_ERROR_PARAM) === undefined
        ? null
        : linkRefusalMessage(c.req.query(LINK_ERROR_CODE_PARAM)),
    canCreateOrganization: canCreateOrganization(user.email, settings),
    // Setup is done once the administrator exists, so a token still set is a loose secret.
    setupTokenStillSet: canCreateOrganization(user.email, settings) && settings.setupToken !== null,
    signUpUrl: new URL("/sign-up", c.req.url).href,
  };
});

export const actions = {
  createOrganization: defineHandler.withValidator({
    body: z.object({
      name: z.string().trim().min(1).max(100),
      slug: z
        .string()
        .trim()
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, numbers and single dashes.")
        .max(48),
    }),
  })(async (c, { body }) => {
    await withFormErrors(() => createOrganization(getAuth(c), c.req.raw.headers, body));
  }),

  invite: defineHandler.withValidator({
    body: z.object({
      organizationId: z.string().min(1),
      email: z.email(),
      role: z.enum(["member", "admin"]),
    }),
  })(async (c, { body }) => {
    await withFormErrors(() => inviteMember(getAuth(c), c.req.raw.headers, body));
  }),

  accept: defineHandler.withValidator({
    body: z.object({ invitationId: z.string().min(1) }),
  })(async (c, { body }) => {
    await withFormErrors(() => acceptInvitation(getAuth(c), c.req.raw.headers, body.invitationId));
  }),

  // Link an outside identity (SPEC 17 flow 3). A native form post, so the browser follows
  // the redirect to the provider itself.
  link: defineHandler(async (c) => {
    const body = await readForm(
      c,
      z.object({
        provider: z.string().min(1).max(32),
        invitationId: z.string().trim().max(200).default(""),
        handle: z.string().trim().max(300).default(""),
        instance: z.string().trim().max(253).default(""),
      }),
    );
    if (body === null) return c.redirect(linkErrorUrl(null, "not_linkable"), 303);
    const invitationId = body.invitationId === "" ? null : body.invitationId;
    try {
      const { url, headers } = await startLink(
        getAuth(c),
        c.env as Record<string, unknown>,
        c.req.raw.headers,
        {
          provider: body.provider,
          invitationId,
          handle: body.handle,
          instance: body.instance,
        },
      );
      return redirectWithAuthHeaders(url, headers);
    } catch (error) {
      if (!(error instanceof LinkRefused)) throw error;
      return c.redirect(linkErrorUrl(invitationId, error.code), 303);
    }
  }),

  // Remove a sign-in method (SPEC 17 flow 4, D22, D26).
  unlink: defineHandler.withValidator({
    body: z.object({ accountId: z.string().min(1).max(200) }),
  })(async (c, { body }) => {
    await withFormErrors(async () => {
      const user = getUser();
      if (user === null) throw new AccountError("accountId", "Sign in first.");
      await unlink(getAuth(c), c.req.raw.headers, user.id, body.accountId);
    });
  }),

  signOut: defineHandler(async (c) => {
    const headers = await signOut(getAuth(c), c.req.raw.headers);
    return redirectWithAuthHeaders("/login", headers);
  }),
};
