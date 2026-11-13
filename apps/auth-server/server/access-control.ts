// Organization roles for Better Auth, built from `core`'s catalog and role map (SPEC D3),
// so Better Auth's `hasPermission` and the kit's `can()` agree. Better Auth's own
// organization-management statements stay as its defaults.

import {
  type Permission,
  permissionCatalog,
  rolePermissions,
  toStatements,
} from "@kiffcollective/bouncer-core";
import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

/** Managing organization-owned API keys. The API key plugin checks these through roles. */
const apiKeyActions = ["create", "read", "update", "delete"];

export const statements = {
  ...defaultStatements,
  apiKey: apiKeyActions,
  ...permissionCatalog,
};

export const ac = createAccessControl(statements);

function appStatements(role: string): Record<string, string[]> {
  const permissions: readonly Permission[] = rolePermissions[role] ?? [];
  return toStatements(permissions);
}

/** Owners and admins manage the organization's API keys; members cannot see them. */
export const roles = {
  owner: ac.newRole({ ...ownerAc.statements, apiKey: apiKeyActions, ...appStatements("owner") }),
  admin: ac.newRole({ ...adminAc.statements, apiKey: apiKeyActions, ...appStatements("admin") }),
  member: ac.newRole({ ...memberAc.statements, apiKey: [], ...appStatements("member") }),
};
