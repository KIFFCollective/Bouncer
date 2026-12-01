import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { canCreateOrganization, readAuthSettings } from "../server/auth-settings.ts";
import { redirectWithAuthHeaders, withFormErrors } from "../server/page-helpers.ts";
import {
  acceptInvitation,
  createOrganization,
  getAccountOverview,
  inviteMember,
  signOut,
} from "../server/services/accounts.ts";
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
  const settings = readAuthSettings(c.env as Record<string, unknown>);
  return {
    ...overview,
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

  signOut: defineHandler(async (c) => {
    const headers = await signOut(getAuth(c), c.req.raw.headers);
    return redirectWithAuthHeaders("/login", headers);
  }),
};
