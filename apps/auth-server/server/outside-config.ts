// Turns the outside provider registry (outside-providers.ts) into Better Auth config.

import type { BetterAuthOptions } from "better-auth";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { OUTSIDE_PLACEHOLDER_EMAIL, type OutsideProvider, canLink } from "./outside-providers.ts";

/**
 * Every provider gets the same profile mapping: the email is replaced (see
 * OUTSIDE_PLACEHOLDER_EMAIL) and never counts as verified, whatever the provider claims
 * (D20, D21). The name and picture pass through for display.
 */
const mapProfileToUser = () => ({ email: OUTSIDE_PLACEHOLDER_EMAIL, emailVerified: false });

/**
 * Shared by every provider. `disableImplicitSignUp`: an unknown identity creates no user
 * unless the sign-in asked for it, which the server only does with an invitation (D21).
 * `overrideUserInfoOnSignIn` off: a provider never rewrites the user's profile.
 */
const common = { disableImplicitSignUp: true, overrideUserInfoOnSignIn: false, mapProfileToUser };

export function socialProvidersFor(
  providers: readonly OutsideProvider[],
): NonNullable<BetterAuthOptions["socialProviders"]> {
  const result: NonNullable<BetterAuthOptions["socialProviders"]> = {};
  for (const provider of providers) {
    const credentials = { clientId: provider.clientId, clientSecret: provider.clientSecret };
    if (provider.id === "google") {
      result.google = { ...credentials, ...common, prompt: "select_account" };
    } else if (provider.id === "github") {
      result.github = { ...credentials, ...common };
    }
  }
  return result;
}

/**
 * The local mock provider, through Better Auth's generic OAuth plugin (part of
 * `better-auth`, no new dependency). Null when it is not enabled. Its base URL is checked
 * to be localhost when the settings are read.
 */
export function mockProviderPlugin(providers: readonly OutsideProvider[]) {
  const mock = providers.find((provider) => provider.id === "mock");
  if (mock?.baseUrl == null) return null;
  return genericOAuth({
    config: [
      {
        providerId: "mock",
        name: mock.label,
        clientId: mock.clientId,
        clientSecret: mock.clientSecret,
        authorizationUrl: `${mock.baseUrl}/authorize`,
        tokenUrl: `${mock.baseUrl}/token`,
        userInfoUrl: `${mock.baseUrl}/userinfo`,
        scopes: ["profile"],
        pkce: true,
        ...common,
        overrideUserInfo: false,
      },
    ],
  });
}

/**
 * Account linking (SPEC 17 checked facts). Implicit linking by email is off for every
 * provider (D20). Explicit linking (M6 S2) needs a live session, so a different email is
 * allowed there; the providers that may link are trusted, which then only affects
 * explicit linking.
 */
export function accountLinkingFor(
  providers: readonly OutsideProvider[],
): NonNullable<NonNullable<BetterAuthOptions["account"]>["accountLinking"]> {
  return {
    enabled: true,
    disableImplicitLinking: true,
    allowDifferentEmails: true,
    updateUserInfoOnLink: false,
    trustedProviders: providers.filter(canLink).map((provider) => provider.id),
  };
}
