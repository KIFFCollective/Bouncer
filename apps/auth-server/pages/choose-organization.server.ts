import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { readForm } from "../server/page-helpers.ts";
import {
  chooseOrganization,
  listOrganizations,
  verifiedOAuthQuery,
} from "../server/services/oauth.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

// Organization choice during an authorization (Paparazzi P3, B3). The consent page sends
// people here when they belong to several organizations and none is active: a token
// acts for one organization, and without a choice it would carry no role permissions.
// The answer sets the active organization — the same switch the account page and the
// session principal use — and continues the authorization with the plugin's
// `/oauth2/continue` endpoint, so the person lands back on the consent page.
export const loader = defineHandler(async (c) => {
  const oauthQuery = await verifiedOAuthQuery(getAuth(c), c.req.url);
  if (oauthQuery === null) return c.redirect("/account");
  if (getUser() === null) return c.redirect(`/login?${oauthQuery}`);
  const organizations = await listOrganizations(getAuth(c), c.req.raw.headers);
  return { oauthQuery, organizations };
});

export const actions = {
  choose: defineHandler(async (c) => {
    const body = await readForm(
      c,
      z.object({
        oauthQuery: z.string().min(1).max(8192),
        organizationId: z.string().min(1).max(200),
      }),
    );
    if (body === null) return c.redirect("/account", 303);
    try {
      const next = await chooseOrganization(
        getAuth(c),
        c.req.raw,
        body.oauthQuery,
        body.organizationId,
      );
      return c.redirect(next, 303);
    } catch {
      // The signed query may have expired, or the organization is not the person's.
      // Either way the authorization restarts at the client; nothing is revealed.
      return c.redirect(`/login?${body.oauthQuery}`, 303);
    }
  }),
};
