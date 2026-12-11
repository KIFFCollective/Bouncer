import { defineHandler, type InferProps } from "void";
import { getSession, getUser } from "void/auth";
import { z } from "zod";
import { readAuthSettings } from "../server/auth-settings.ts";
import { readForm } from "../server/page-helpers.ts";
import { vocabulary } from "../server/permissions.ts";
import { listMemberships } from "../server/services/principal.ts";
import { answerConsent, describeConsent, verifiedOAuthQuery } from "../server/services/oauth.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

// The OAuth provider sends people here with a signed query when a client asks for scopes
// they have not yet granted. The answer posts natively, so the browser follows the
// redirect back to the client.
export const loader = defineHandler(async (c) => {
  // Nothing from the query is shown until its signature checks out.
  const oauthQuery = await verifiedOAuthQuery(getAuth(c), c.req.url);
  if (oauthQuery === null) return c.redirect("/account");
  const user = getUser();
  if (user === null) return c.redirect(`/login?${oauthQuery}`);

  // Organization choice (Paparazzi P3): a token acts for one organization, and a person
  // in several with none active would grant a token that carries no role permissions.
  // They pick one first; the choice page continues the authorization with the same
  // signed query.
  const state = getSession();
  if (state !== null && state.session.activeOrganizationId == null) {
    const memberships = await listMemberships(getAuth(c), user.id);
    if (memberships.length > 1) return c.redirect(`/choose-organization?${oauthQuery}`);
  }

  const request = await describeConsent(
    getAuth(c),
    c.req.raw.headers,
    oauthQuery,
    readAuthSettings(c.env as Record<string, unknown>).oauthResources,
  );
  // Each app scope's one-line description, from the manifests (D49). OIDC scopes such as
  // `openid` have no description and show as plain code.
  const descriptions: Record<string, string> = {};
  for (const scope of request.scopes) {
    const description = vocabulary.descriptions[scope];
    if (description !== undefined) descriptions[scope] = description;
  }
  return { ...request, oauthQuery, descriptions };
});

export const actions = {
  answer: defineHandler(async (c) => {
    const body = await readForm(
      c,
      z.object({ oauthQuery: z.string().min(1).max(8192), decision: z.enum(["accept", "deny"]) }),
    );
    if (body === null) return c.redirect("/account", 303);
    const next = await answerConsent(
      getAuth(c),
      c.req.raw,
      body.oauthQuery,
      body.decision === "accept",
    );
    return c.redirect(next, 303);
  }),
};
