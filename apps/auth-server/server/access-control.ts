// Organization roles for Better Auth, built from this deployment's merged vocabulary
// (D3 as amended by D49, SPEC D3), so Better Auth's `hasPermission` and the kit's `can()`
// agree. Better Auth's own organization-management statements stay as its defaults.

import { toStatements } from "@kiffcollective/bouncer-core";
import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";
import { vocabulary } from "./permissions.ts";

/** Managing organization-owned API keys. The API key plugin checks these through roles. */
const apiKeyActions = ["create", "read", "update", "delete"];

export const statements = {
  ...defaultStatements,
  apiKey: apiKeyActions,
  ...vocabulary.catalog,
};

export const ac = createAccessControl(statements);

function appStatements(role: string): Record<string, string[]> {
  const permissions = vocabulary.rolePermissions[role] ?? [];
  return toStatements(permissions);
}

/** Owners and admins manage the organization's API keys; members cannot see them. */
export const roles = {
  owner: ac.newRole({ ...ownerAc.statements, apiKey: apiKeyActions, ...appStatements("owner") }),
  admin: ac.newRole({ ...adminAc.statements, apiKey: apiKeyActions, ...appStatements("admin") }),
  member: ac.newRole({ ...memberAc.statements, apiKey: [], ...appStatements("member") }),
};
