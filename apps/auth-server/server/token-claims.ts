// Custom claims on access tokens (SPEC 9 rule 4, SPEC 10). Pure, so it is easy to unit
// test (test/token-claims.test.ts); oauth-config.ts loads the data and calls it.

import { Claim, type Permission, permissionsForRoles } from "@kiffcollective/bouncer-core";
import { chooseMembership, type Membership, parseRoles } from "./services/principal.ts";
import { vocabulary } from "./permissions.ts";

/**
 * Claims for a token issued to a person. `entitlements` (RFC 9068) holds the permissions
 * of their role in the organization the token acts for, so the kit can narrow the token's
 * scopes to the role without calling auth. Claims are frozen until the token expires
 * (D5), which is why access tokens are short-lived.
 */
export function userTokenClaims(
  user: { readonly name: string },
  activeOrganizationId: string | null | undefined,
  memberships: readonly Membership[],
): Record<string, unknown> {
  const membership = chooseMembership(activeOrganizationId, memberships);
  const roles = membership === null ? [] : parseRoles(membership.role);
  const entitlements: Permission[] = permissionsForRoles(vocabulary, roles);
  return {
    [Claim.name]: user.name.trim() === "" ? null : user.name,
    [Claim.orgId]: membership?.organizationId ?? null,
    [Claim.roles]: roles,
    [Claim.entitlements]: entitlements,
  };
}

/**
 * Claims for a client credentials token. Its `sub` is the client id, so the marker is the
 * only way to tell it from a user token (SPEC 9, rule 4). Its scopes were assigned by an
 * admin (SPEC 10).
 */
export function machineTokenClaims(): Record<string, unknown> {
  return { [Claim.machine]: true };
}
