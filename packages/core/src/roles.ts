import type { Vocabulary } from "./manifests.ts";
import { parsePermission } from "./permission.ts";
import type { Permission, Principal } from "./principal.ts";

/**
 * Helpers over one deployment's merged vocabulary (D49). The vocabulary is built from the
 * accepted manifests by `buildVocabulary`; `core` holds no catalog of its own, so adding a
 * product is a data change in the auth server, not a change or release here. Scopes and
 * permissions are written `resource:action`. Apps only ever ask
 * `can(principal, resource, action)`.
 */

/** True when `permission` names a resource and action in the vocabulary. */
export function isCatalogPermission(vocabulary: Vocabulary, permission: string): boolean {
  const parsed = parsePermission(permission);
  if (parsed === null) return false;
  if (!Object.hasOwn(vocabulary.catalog, parsed.resource)) return false;
  const actions: readonly string[] = vocabulary.catalog[parsed.resource] ?? [];
  return actions.includes(parsed.action);
}

/**
 * The union of the permissions of `roles`, sorted and without duplicates. Unknown roles
 * add nothing, so a typo narrows access instead of widening it.
 */
export function permissionsForRoles(
  vocabulary: Vocabulary,
  roles: readonly string[],
): Permission[] {
  const result = new Set<Permission>();
  for (const role of roles) {
    if (!Object.hasOwn(vocabulary.rolePermissions, role)) continue;
    for (const permission of vocabulary.rolePermissions[role] ?? []) result.add(permission);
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
    // `Object.hasOwn`, not `??=`: a resource named like a prototype key ("constructor"
    // passes the permission pattern) must not find `Object.prototype.constructor` here
    // and crash on `.push`. This also takes user input (`createKey`), so a crash would
    // be a 500, not a form error.
    if (!Object.hasOwn(result, resource)) result[resource] = [];
    result[resource]!.push(action);
  }
  return result;
}

/**
 * Flattens statements into permissions, keeping only those in the vocabulary, sorted and
 * without duplicates. Anything unknown or malformed is dropped (fail closed).
 */
export function fromStatements(vocabulary: Vocabulary, statements: unknown): Permission[] {
  if (typeof statements !== "object" || statements === null) return [];
  const result = new Set<Permission>();
  for (const [resource, actions] of Object.entries(statements)) {
    if (!Array.isArray(actions)) continue;
    for (const action of actions) {
      if (typeof action !== "string") continue;
      const permission = `${resource}:${action}` as const;
      if (isCatalogPermission(vocabulary, permission)) result.add(permission);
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
