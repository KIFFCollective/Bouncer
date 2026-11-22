// Settings for Better Auth's OAuth 2.1 provider (`@better-auth/oauth-provider`, SPEC D10).
// Checked against the plugin's 1.7.18 source:
// - Access tokens are JWTs with `typ: at+jwt` (RFC 9068) when the request names a
//   `resource`; otherwise they are opaque, which the kit refuses (D5).
// - Its only outbound fetch is back-channel logout, which is not configured, so the
//   server never fetches its own URL and needs no `global_fetch_strictly_public`.

import { permissionCatalog } from "@kiffcollective/bouncer-core";
import type { oauthProvider } from "@better-auth/oauth-provider";
import { type AuthSettings, canCreateOrganization } from "./auth-settings.ts";
import type { Membership } from "./services/principal.ts";
import { machineTokenClaims, userTokenClaims } from "./token-claims.ts";

type OAuthProviderOptions = Parameters<typeof oauthProvider>[0];

/** Every `resource:action` in the catalog is also an OAuth scope (SPEC 10). */
export const APP_SCOPES: string[] = Object.entries(permissionCatalog).flatMap(
  ([resource, actions]) => actions.map((action) => `${resource}:${action}`),
);

export const OIDC_SCOPES = ["openid", "profile", "email", "offline_access"];

/** Access tokens live 15 minutes: their claims cannot change until they expire (D5). */
export const ACCESS_TOKEN_SECONDS = 15 * 60;

interface ClaimsAdapter {
  findOne<T>(query: {
    model: string;
    where: { field: string; value: string }[];
  }): Promise<T | null>;
  findMany<T>(query: { model: string; where: { field: string; value: string }[] }): Promise<T[]>;
}

export function oauthProviderOptions(settings: AuthSettings): OAuthProviderOptions {
  // Clients and resources are managed by the bootstrap administrator only. The plugin's
  // default lets any signed-in user create clients.
  const isAdmin = ({ user }: { user?: { email: string } | undefined }) =>
    user !== undefined && canCreateOrganization(user.email, settings);

  return {
    loginPage: "/login",
    consentPage: "/consent",
    scopes: [...OIDC_SCOPES, ...APP_SCOPES],
    resources: [...settings.oauthResources],
    accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
    m2mAccessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
    allowDynamicClientRegistration: false,
    clientPrivileges: isAdmin,
    resourcePrivileges: isAdmin,
    extensions: [
      {
        claims: {
          accessToken: async ({ ctx, user, sessionId }) => {
            if (user === undefined || user === null) return machineTokenClaims();
            const adapter = ctx.context.adapter as unknown as ClaimsAdapter;
            const [session, memberships] = await Promise.all([
              sessionId === undefined
                ? Promise.resolve(null)
                : adapter.findOne<{ activeOrganizationId?: string | null }>({
                    model: "session",
                    where: [{ field: "id", value: sessionId }],
                  }),
              adapter.findMany<Membership>({
                model: "member",
                where: [{ field: "userId", value: user.id }],
              }),
            ]);
            return userTokenClaims(user, session?.activeOrganizationId, memberships);
          },
        },
      },
    ],
  };
}
