// Pure rules for API keys (SPEC 10, D16), free of runtime imports so they are easy to
// unit test (test/api-keys.test.ts). The calls into Better Auth are in
// services/api-keys.ts.

import {
  fromStatements,
  intersectPermissions,
  type Permission,
  type Principal,
  permissionsForRoles,
} from "@kiffcollective/bouncer-core";
import { ORG_KEYS, USER_KEYS } from "./api-key-config.ts";
import { type Membership, parseRoles } from "./services/principal.ts";
import { vocabulary } from "./permissions.ts";

export type KeyOwner = "user" | "org";

/** Roles that manage an organization's own keys. Matches `access-control.ts`. */
const KEY_MANAGER_ROLES = new Set(["owner", "admin"]);

export interface KeyRecord {
  readonly id: string;
  readonly configId: string;
  readonly referenceId: string;
  readonly name: string | null;
  readonly start: string | null;
  readonly permissions?: unknown;
  readonly metadata: unknown;
  readonly createdAt: Date | string;
  readonly expiresAt: Date | string | null;
  readonly lastRequest: Date | string | null;
}

export interface KeySummary {
  readonly id: string;
  readonly name: string;
  /** The first characters, for recognising a key. Never the whole key. */
  readonly start: string;
  readonly owner: KeyOwner;
  readonly orgId: string | null;
  readonly permissions: readonly Permission[];
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly lastUsedAt: string | null;
}

/** The organization a user-owned key acts for, recorded in its metadata at creation. */
export function keyOrgId(
  key: Pick<KeyRecord, "configId" | "referenceId" | "metadata">,
): string | null {
  if (key.configId === ORG_KEYS) return key.referenceId;
  const metadata = parseJson(key.metadata);
  return typeof metadata === "object" && metadata !== null && "orgId" in metadata
    ? typeof metadata.orgId === "string" && metadata.orgId !== ""
      ? metadata.orgId
      : null
    : null;
}

export function keyPermissions(key: Pick<KeyRecord, "permissions">): Permission[] {
  return fromStatements(vocabulary, parseJson(key.permissions));
}

/** The permissions a member may put on a key: their own, from their role (SPEC 10). */
export function grantablePermissions(membership: Membership | null): Permission[] {
  return membership === null ? [] : permissionsForRoles(vocabulary, parseRoles(membership.role));
}

export function canManageOrgKeys(membership: Membership | null): boolean {
  return membership !== null && parseRoles(membership.role).some((r) => KEY_MANAGER_ROLES.has(r));
}

/**
 * The principal behind a verified key (SPEC 10):
 * - user-owned: the key's permissions narrowed to the owner's current role in the key's
 *   organization, so demoting the owner narrows the key at once;
 * - organization-owned: the key's permissions only.
 * Returns null when the owner or organization no longer exists.
 */
export function keyPrincipal(
  key: KeyRecord,
  context: {
    readonly owner: { readonly id: string; readonly name: string } | null;
    readonly ownerMemberships: readonly Membership[];
    readonly orgExists: boolean;
  },
): Principal | null {
  const permissions = keyPermissions(key);
  const orgId = keyOrgId(key);
  if (key.configId === ORG_KEYS) {
    if (!context.orgExists) return null;
    return {
      id: key.id,
      name: null,
      kind: "apiKey",
      credentialKind: "apiKey",
      credentialId: key.id,
      ownerUserId: null,
      orgId,
      roles: [],
      permissions,
    };
  }
  if (key.configId !== USER_KEYS || context.owner === null) return null;
  const membership = context.ownerMemberships.find((m) => m.organizationId === orgId) ?? null;
  const roles = membership === null ? [] : parseRoles(membership.role);
  return {
    id: context.owner.id,
    name: context.owner.name.trim() === "" ? null : context.owner.name,
    kind: "apiKey",
    credentialKind: "apiKey",
    credentialId: key.id,
    ownerUserId: context.owner.id,
    orgId: membership === null ? null : orgId,
    roles,
    permissions: intersectPermissions(permissions, permissionsForRoles(vocabulary, roles)),
  };
}

export function summarize(key: KeyRecord): KeySummary {
  return {
    id: key.id,
    name: key.name ?? "",
    start: key.start ?? "",
    owner: key.configId === ORG_KEYS ? "org" : "user",
    orgId: keyOrgId(key),
    permissions: keyPermissions(key),
    createdAt: toIso(key.createdAt) ?? "",
    expiresAt: toIso(key.expiresAt),
    lastUsedAt: toIso(key.lastRequest),
  };
}

/** Better Auth stores JSON columns as text; some calls hand back the parsed value. */
function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
