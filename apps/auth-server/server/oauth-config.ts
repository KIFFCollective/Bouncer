// Settings for Better Auth's OAuth 2.1 provider (`@better-auth/oauth-provider`, SPEC D10).
// Checked against the plugin's 1.7.18 source:
// - Access tokens are JWTs with `typ: at+jwt` (RFC 9068) when the request names a
//   `resource`; otherwise they are opaque, which the kit refuses (D5).
// - Its only outbound fetch is back-channel logout, which is not configured, so the
//   server never fetches its own URL and needs no `global_fetch_strictly_public`.

import type { oauthProvider } from "@better-auth/oauth-provider";
import type { PermissionManifest } from "@kiffcollective/bouncer-core";
import { type AuthSettings, AuthSettingsError, canCreateOrganization } from "./auth-settings.ts";
import { manifestFor, vocabulary } from "./permissions.ts";
import type { Membership } from "./services/principal.ts";
import { machineTokenClaims, userTokenClaims } from "./token-claims.ts";

type OAuthProviderOptions = Parameters<typeof oauthProvider>[0];

/** Every `resource:action` in the merged vocabulary is also an OAuth scope (SPEC 10). */
export const APP_SCOPES: string[] = [...vocabulary.permissions];

export const OIDC_SCOPES = ["openid", "profile", "email", "offline_access"];

/** One app's scopes: the permissions its own manifest declares, sorted. */
function appScopes(manifest: PermissionManifest): string[] {
  return Object.entries(manifest.resources)
    .flatMap(([resource, declaration]) =>
      Object.keys(declaration.actions).map((action) => `${resource}:${action}`),
    )
    .sort();
}

/**
 * The audiences this server mints tokens for. An entry that names an app id also gives the
 * audience that app's scopes plus the OIDC scopes as its `allowedScopes`, so a token minted
 * for one app cannot carry another app's permissions: Better Auth narrows a request to the
 * intersection with each requested resource's list and refuses one left with nothing
 * (`invalid_scope`, checked in the plugin's source, DECISIONS 2026-12-10). A bare origin
 * entry carries no list, exactly as before. Seeding is insertOnly (the plugin's default),
 * so a row that already exists keeps its old empty list until it is re-created.
 */
export function oauthResourceInputs(
  settings: AuthSettings,
): Array<string | { identifier: string; allowedScopes: string[] }> {
  return settings.oauthResources.map(({ app, origin }) => {
    if (app === null) return origin;
    const manifest = manifestFor(app);
    if (manifest === null) {
      throw new AuthSettingsError(
        `AUTH_OAUTH_RESOURCES names app "${app}", but no manifest in permissions/ declares it`,
      );
    }
    return { identifier: origin, allowedScopes: [...OIDC_SCOPES, ...appScopes(manifest)] };
  });
}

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
    resources: oauthResourceInputs(settings),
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
