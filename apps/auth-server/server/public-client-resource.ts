// A public client (open registration, D54) must name its `resource` when it asks for
// authorization (D57). The provider plugin only holds a code exchange or a refresh to the
// resources the authorization request listed; with none listed, the client could name any
// audience it is linked to at the code exchange, one the person never saw. With one
// listed, the plugin itself refuses anything outside it with `invalid_target`, on both
// grants. Confidential clients, which only the administrator creates, are not affected.
//
// The refusal is the plugin's own: a request without `resource` is given one that no
// deployment can configure, so the plugin answers `invalid_target` only after it has
// checked the client and its redirect URI. Tradeoff: an indirect way to say it (the error
// description carries the marker below), against copying the plugin's redirect URI rules
// here, where a mistake would be an open redirect.
//
// A Better Auth hook rather than the gate middleware, so it matches the endpoint the
// router resolved, not a spelling of its URL.

import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

/** Never an audience: those are origins (AUTH_OAUTH_RESOURCES). */
export const MISSING_RESOURCE = "urn:bouncer:error:the-resource-parameter-is-required";

export function publicClientResource(): BetterAuthPlugin {
  return {
    id: "bouncer-public-client-resource",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/oauth2/authorize",
          handler: createAuthMiddleware(async (ctx) => {
            // The provider reads a POST authorization from the body, a GET from the query.
            const key = ctx.method === "POST" ? "body" : "query";
            const params = ctx[key] as Record<string, unknown> | undefined;
            if (params === undefined) return;
            if (params["resource"] !== undefined && params["resource"] !== "") return;
            const clientId = params["client_id"];
            if (typeof clientId !== "string") return;
            const client = await ctx.context.adapter.findOne<{
              tokenEndpointAuthMethod?: string | null;
            }>({ model: "oauthClient", where: [{ field: "clientId", value: clientId }] });
            if (client?.tokenEndpointAuthMethod !== "none") return;
            return { context: { [key]: { ...params, resource: MISSING_RESOURCE } } };
          }),
        },
      ],
    },
  };
}
