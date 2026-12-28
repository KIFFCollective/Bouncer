import { apiKey } from "@better-auth/api-key";
import { oauthProvider } from "@better-auth/oauth-provider";
import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins/jwt";
import { organization } from "better-auth/plugins/organization";
import { ac, roles } from "./access-control.ts";
import { ATPROTO_PATHS } from "./atproto-config.ts";
import { atprotoSignIn } from "./atproto-plugin.ts";
import { API_KEY_HTTP_PATHS, apiKeyConfigurations } from "./api-key-config.ts";
import { MASTODON_PATHS } from "./mastodon-config.ts";
import { mastodonSignIn } from "./mastodon-plugin.ts";
import { oauthProviderOptions } from "./oauth-config.ts";
import { publicClientResource } from "./public-client-resource.ts";
import { accountLinkingFor, mockProviderPlugin, socialProvidersFor } from "./outside-config.ts";
import {
  decideOutsideSignUp,
  OUTSIDE_CALLBACK_PATHS,
  OUTSIDE_PLACEHOLDER_EMAIL,
  readInvitationCookie,
  readOutsideProviders,
  withoutUpstreamTokens,
} from "./outside-providers.ts";
import { recordAudit } from "./services/audit.ts";
import { d1MastodonApps } from "./services/mastodon-apps.ts";
import {
  canCreateOrganization,
  decideSignUp,
  INVITATION_HEADER,
  type InvitationRecord,
  readAuthSettings,
  SETUP_TOKEN_HEADER,
  setupTokenMatches,
  trustedOriginsFor,
} from "./auth-settings.ts";

/** Shown when invite-only sign-up refuses an address. Does not reveal whether an account exists. */
const SIGN_UP_REFUSED =
  "Sign-up needs a valid invitation link for this email address. Ask an administrator for one.";

/**
 * Better Auth error code for a refused sign-up. It is passed to the login page when an
 * outside sign-in is refused; the page shows one message for every failure (SPEC 17 flow 2).
 */
const SIGN_UP_REFUSED_CODE = "SIGN_UP_REFUSED";

/**
 * Better Auth's own HTTP endpoints that start an outside sign-in or link. Off, so every
 * outside flow starts from this server's pages, which apply the provider modes (D23) and
 * decide when sign-up may be requested (D21). `auth.api` calls still work. The provider
 * callbacks stay on.
 */
const OUTSIDE_START_PATHS = [
  "/sign-in/social",
  "/link-social",
  "/sign-in/oauth2",
  "/oauth2/link",
  ATPROTO_PATHS.signIn,
  ATPROTO_PATHS.link,
  MASTODON_PATHS.signIn,
  MASTODON_PATHS.link,
];

/**
 * Better Auth's unlink endpoint. Off, so every removal goes through the account page,
 * which applies the two-method rule for owners (D26) and writes the audit entry (D22).
 * Better Auth's own guard only refuses the very last account.
 */
const UNLINK_PATHS = ["/unlink-account"];

/**
 * The Better Auth configuration for this server. Void calls it once per origin with its
 * own defaults (database, secret, base URL); `defaults` is spread first because Void
 * does not deep merge (TECH_STACK 8.1).
 *
 * Per-request values (cookies, headers, path) are read inside Better Auth hooks via
 * `context.request` / `context.headers` — the config function itself receives no request.
 */
export function buildAuthOptions(
  defaults: BetterAuthOptions,
  env: Record<string, unknown>,
  origin: string,
) {
  const settings = readAuthSettings(env);
  const outsideProviders = readOutsideProviders(env);
  const mockProvider = mockProviderPlugin(outsideProviders);

  return {
    ...defaults,
    trustedOrigins: trustedOriginsFor(settings, origin),
    session: {
      ...defaults.session,
      // Other apps validate sessions against this server. A cached session cookie would
      // let a signed-out user pass until it expired (SPEC 10).
      cookieCache: { enabled: false },
    },
    // API keys are created, listed and revoked only through this server's pages, which
    // check permissions and write the audit trail. Better Auth's own HTTP endpoints for
    // keys would bypass both, so they are switched off (`auth.api` calls still work).
    // `/token` is the JWT plugin's session-token endpoint. Off, so browser sessions never
    // get a JWT signed with the access-token key (OAuth provider docs).
    disabledPaths: [
      ...(defaults.disabledPaths ?? []),
      ...API_KEY_HTTP_PATHS,
      ...OUTSIDE_START_PATHS,
      ...UNLINK_PATHS,
      "/token",
    ],
    socialProviders: socialProvidersFor(outsideProviders),
    account: {
      ...defaults.account,
      accountLinking: accountLinkingFor(outsideProviders),
    },
    // Shared across Worker instances, so every instance sees the same count.
    rateLimit: { ...defaults.rateLimit, storage: "database" },
    advanced: {
      ...defaults.advanced,
      ...(settings.cookieDomain === null
        ? {}
        : { crossSubDomainCookies: { enabled: true, domain: settings.cookieDomain } }),
    },
    databaseHooks: {
      user: {
        create: {
          // Runs for every way an account can be created, so it is the one place
          // invite-only sign-up is enforced.
          before: async (user, context) => {
            // An outside identity's first sign-in (SPEC 17 flow 2). Users are only
            // created on the OAuth callback when the flow was started from the sign-up
            // page with an invitation (`requestSignUp`, outside-identity.ts), which also
            // set the invitation cookie.
            if (context !== null && OUTSIDE_CALLBACK_PATHS.has(context.path ?? "")) {
              const invitationId = readInvitationCookie(context.headers?.get("cookie") ?? null);
              const adapter = context.context.adapter;
              const invitation =
                invitationId === null ? null : await findInvitation(adapter, invitationId);
              const emailTaken =
                invitation !== null &&
                (await adapter.findOne({
                  model: "user",
                  where: [{ field: "email", value: invitation.email.trim().toLowerCase() }],
                })) !== null;
              const decision = decideOutsideSignUp(
                invitation,
                { bootstrapEmail: settings.bootstrapEmail, emailTaken },
                new Date(),
              );
              if (!decision.allowed) {
                throw new APIError("FORBIDDEN", {
                  code: SIGN_UP_REFUSED_CODE,
                  message: SIGN_UP_REFUSED,
                });
              }
              return { data: { ...user, email: decision.email, emailVerified: false } };
            }
            // No endpoint context means a direct server call with no request to judge,
            // so no invitation can be presented. Only the settings rules apply.
            const invitationId = context?.headers?.get(INVITATION_HEADER)?.trim() ?? "";
            const invitation =
              context === null || invitationId === ""
                ? null
                : await findInvitation(context.context.adapter, invitationId);
            const presentedToken = context?.headers?.get(SETUP_TOKEN_HEADER) ?? null;
            const setupTokenValid = await setupTokenMatches(presentedToken, settings.setupToken);
            const decision = decideSignUp(
              user.email,
              settings,
              { invitation, setupTokenValid },
              new Date(),
            );
            if (!decision.allowed) {
              throw new APIError("FORBIDDEN", {
                code: SIGN_UP_REFUSED_CODE,
                message: SIGN_UP_REFUSED,
              });
            }
            return { data: { ...user, emailVerified: decision.emailVerified } };
          },
        },
      },
      account: {
        // Every account write goes through these hooks, so upstream access, refresh and
        // ID tokens are never stored (D24). Bouncer only needs the identity proof.
        create: {
          before: async (account) => ({ data: withoutUpstreamTokens(account) }),
          // D22: linking an outside identity writes an audit entry. Email and password
          // accounts (`credential`) are created with the user and are not outside links.
          after: async (account) => {
            if (account.providerId === "credential") return;
            await recordAudit({
              action: "identity.link",
              actorUserId: account.userId,
              orgId: null,
              targetId: account.id,
              detail: { provider: account.providerId },
            });
          },
        },
        update: {
          before: async (account) => ({ data: withoutUpstreamTokens(account) }),
        },
      },
    },
    plugins: [
      organization({
        ac,
        roles,
        allowUserToCreateOrganization: (user) => canCreateOrganization(user.email, settings),
      }),
      // The issuer is this server's origin, not `<origin>/api/auth`, so the discovery
      // documents sit at the root `/.well-known/*` paths, which routes/.well-known serves.
      jwt({ disableSettingJwtHeader: true, jwt: { issuer: origin } }),
      apiKey(apiKeyConfigurations),
      oauthProvider(oauthProviderOptions(settings)),
      // A public client names its audience when it asks for authorization (D57).
      publicClientResource(),
      // Always present, so `auth.api` is typed; its endpoints answer 404 unless
      // AUTH_OUTSIDE_PROVIDERS lists atproto (D23).
      atprotoSignIn({
        provider: outsideProviders.find((provider) => provider.id === "atproto") ?? null,
        origin: origin,
        privateKey: env.AUTH_ATPROTO_PRIVATE_KEY,
        email: OUTSIDE_PLACEHOLDER_EMAIL,
      }),
      // Same for Mastodon: 404 unless listed, and only allowlisted instances (D28).
      mastodonSignIn({
        provider: outsideProviders.find((provider) => provider.id === "mastodon") ?? null,
        origin: origin,
        email: OUTSIDE_PLACEHOLDER_EMAIL,
        apps: d1MastodonApps,
      }),
      ...(mockProvider === null ? [] : [mockProvider]),
    ],
  } satisfies BetterAuthOptions;
}

interface InvitationReader {
  findOne<T = unknown>(query: {
    model: string;
    where: { field: string; value: string }[];
  }): Promise<T | null>;
}

async function findInvitation(
  adapter: InvitationReader,
  id: string,
): Promise<InvitationRecord | null> {
  return adapter.findOne<InvitationRecord>({
    model: "invitation",
    where: [{ field: "id", value: id }],
  });
}
