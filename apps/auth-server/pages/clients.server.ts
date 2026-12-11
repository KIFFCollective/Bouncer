import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import {
  canCreateOrganization,
  oauthAudiences,
  readAuthSettings,
} from "../server/auth-settings.ts";
import { APP_SCOPES, OIDC_SCOPES } from "../server/oauth-config.ts";
import { withFormErrors } from "../server/page-helpers.ts";
import { deleteClient, listClients } from "../server/services/oauth.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

// OAuth clients (SPEC 8, D10), for the bootstrap administrator only. Creating a client
// goes through POST /api/clients so the secret is shown exactly once.
export const loader = defineHandler(async (c) => {
  const user = getUser();
  if (user === null) return c.redirect("/login");
  const settings = readAuthSettings(c.env as Record<string, unknown>);
  if (!canCreateOrganization(user.email, settings)) return c.redirect("/account");
  return {
    clients: await listClients(getAuth(c), c.req.raw.headers),
    resources: oauthAudiences(settings),
    userScopes: [...OIDC_SCOPES, ...APP_SCOPES],
    appScopes: APP_SCOPES,
    issuer: new URL(c.req.url).origin,
  };
});

export const actions = {
  remove: defineHandler.withValidator({
    body: z.object({ clientId: z.string().min(1).max(200) }),
  })(async (c, { body }) => {
    const user = getUser();
    const settings = readAuthSettings(c.env as Record<string, unknown>);
    if (user === null || !canCreateOrganization(user.email, settings))
      return c.redirect("/account");
    await withFormErrors(() => deleteClient(getAuth(c), c.req.raw.headers, body.clientId));
    return undefined;
  }),
};
