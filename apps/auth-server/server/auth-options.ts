import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins/jwt";
import { organization } from "better-auth/plugins/organization";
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
export const SIGN_UP_REFUSED =
  "Sign-up needs a valid invitation link for this email address. Ask an administrator for one.";

/**
 * The Better Auth configuration for this server. Void calls it per request with its own
 * defaults (database, secret, base URL); `defaults` is spread first because Void does
 * not deep merge (TECH_STACK 8.1).
 */
export function buildAuthOptions(
  defaults: BetterAuthOptions,
  env: Record<string, unknown>,
  request: Request,
) {
  const settings = readAuthSettings(env);
  const requestOrigin = new URL(request.url).origin;

  return {
    ...defaults,
    trustedOrigins: trustedOriginsFor(settings, requestOrigin),
    session: {
      ...defaults.session,
      // Other apps validate sessions against this server. A cached session cookie would
      // let a signed-out user pass until it expired (SPEC 10).
      cookieCache: { enabled: false },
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
              throw new APIError("FORBIDDEN", { message: SIGN_UP_REFUSED });
            }
            return { data: { ...user, emailVerified: decision.emailVerified } };
          },
        },
      },
    },
    plugins: [
      organization({
        allowUserToCreateOrganization: (user) => canCreateOrganization(user.email, settings),
      }),
      jwt(),
    ],
  } satisfies BetterAuthOptions;
}

interface InvitationReader {
  findOne<T>(query: {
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
