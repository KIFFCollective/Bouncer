import type { Permission, Principal } from "./principal.ts";

/**
 * The permission vocabulary every app shares (SPEC D3): each resource and the actions on
 * it. Scopes and permissions are written `resource:action`. A deployer edits this list and
 * the role map below; apps only ever ask `can(principal, resource, action)`.
 *
 * `demo` is used by the demo app. Organization management (inviting members and so on)
 * stays with Better Auth's own organization roles and is not listed here.
 */
export const permissionCatalog = {
  demo: ["read", "write"],
  /**
   * Texture conversion for Paparazzi: `read` covers formats, own jobs and results,
   * `convert` covers uploads and jobs. Paparazzi P0, decision 10.4 A.
   */
  textures: ["read", "convert"],
  /** Plans and balances of an organization (SPEC 18). */
  billing: ["read", "manage"],
  /**
   * Writing usage to the billing server. No role grants it: only a machine client that the
   * operator creates with this scope can hold it.
   */
  usage: ["write"],
} as const satisfies Record<string, readonly string[]>;

export type Resource = keyof typeof permissionCatalog;

/**
 * Role name to permissions. Role names match Better Auth's organization roles, so a
 * member's role in their organization decides their permissions.
 */
export const rolePermissions: Readonly<Record<string, readonly Permission[]>> = {
  owner: [
    "demo:read",
    "demo:write",
    "textures:read",
    "textures:convert",
    "billing:read",
    "billing:manage",
  ],
  admin: [
    "demo:read",
    "demo:write",
    "textures:read",
    "textures:convert",
    "billing:read",
    "billing:manage",
  ],
  member: ["demo:read", "textures:read", "textures:convert"],
};

/** True when `permission` names a resource and action in the catalog. */
export function isCatalogPermission(permission: string): boolean {
  const separator = permission.indexOf(":");
  if (separator < 0) return false;
  const resource = permission.slice(0, separator);
  const action = permission.slice(separator + 1);
  if (!Object.hasOwn(permissionCatalog, resource)) return false;
  const actions: readonly string[] = permissionCatalog[resource as Resource];
  return actions.includes(action);
}

/**
 * The union of the permissions of `roles`, sorted and without duplicates. Unknown roles
 * add nothing, so a typo narrows access instead of widening it.
 */
export function permissionsForRoles(roles: readonly string[]): Permission[] {
  const result = new Set<Permission>();
  for (const role of roles) {
    if (!Object.hasOwn(rolePermissions, role)) continue;
    for (const permission of rolePermissions[role] ?? []) result.add(permission);
  }
  return [...result].sort();
}

/** True when the principal holds `resource:action`. No principal means no permission. */
export function can(principal: Principal | null, resource: string, action: string): boolean {
  if (principal === null) return false;
  return principal.permissions.includes(`${resource}:${action}`);
}

/** Permissions grouped by resource, the shape Better Auth uses: `{ demo: ["read"] }`. */
export type Statements = Record<string, string[]>;

/** Groups permissions by resource. */
export function toStatements(permissions: readonly Permission[]): Statements {
  const result: Statements = {};
  for (const permission of permissions) {
    const separator = permission.indexOf(":");
    const resource = permission.slice(0, separator);
    const action = permission.slice(separator + 1);
    (result[resource] ??= []).push(action);
  }
  return result;
}

/**
 * Flattens statements into permissions, keeping only those in the catalog, sorted and
 * without duplicates. Anything unknown or malformed is dropped (fail closed).
 */
export function fromStatements(statements: unknown): Permission[] {
  if (typeof statements !== "object" || statements === null) return [];
  const result = new Set<Permission>();
  for (const [resource, actions] of Object.entries(statements)) {
    if (!Array.isArray(actions)) continue;
    for (const action of actions) {
      if (typeof action !== "string") continue;
      const permission = `${resource}:${action}` as const;
      if (isCatalogPermission(permission)) result.add(permission);
    }
  }
  return [...result].sort();
}

/** Permissions present in both lists, sorted. Used to narrow a key to its owner's role. */
export function intersectPermissions(
  a: readonly Permission[],
  b: readonly Permission[],
): Permission[] {
  const other = new Set(b);
  return [...new Set(a.filter((permission) => other.has(permission)))].sort();
}
