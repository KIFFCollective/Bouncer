import { isPermission, isPermissionPart } from "./permission.ts";
import type { Permission } from "./principal.ts";

/**
 * A product's permission manifest (D49): the resources it owns, the actions on them with
 * one-line descriptions, and the grants to Bouncer's organization roles. Each product keeps
 * this file in its own repo; the auth server deployment loads the copies it has accepted.
 * The format is `manifest.schema.json` beside this package's `package.json`.
 *
 * Validation is strict and fail closed: `parseManifest` rejects anything it does not know,
 * and `buildVocabulary` rejects clashes, so a bad manifest is an error, never a silent
 * change to what the server grants.
 */

/** Bouncer's own app id. Its manifest declares the core resources (`billing`, `usage`). */
export const BOUNCER_APP = "bouncer";

/** The organization roles a manifest may grant to. Manifests cannot invent roles. */
export const MANIFEST_ROLES = ["owner", "admin", "member"] as const;
export type ManifestRole = (typeof MANIFEST_ROLES)[number];

/**
 * Resource names no manifest may declare: Better Auth's organization statements, plus the
 * `apiKey` statement the auth server adds to them (`server/access-control.ts`). A manifest
 * declaring one would collide with organization management.
 */
export const RESERVED_RESOURCES: readonly string[] = [
  "ac",
  "organization",
  "member",
  "invitation",
  "team",
  "apiKey",
];

/** One resource of a manifest: what it is, and its actions with one-line descriptions. */
export interface ManifestResource {
  readonly description: string;
  readonly actions: Readonly<Record<string, string>>;
}

/** A parsed manifest. Built by `parseManifest`; do not construct one by hand. */
export interface PermissionManifest {
  /** App id: a lowercase slug, unique across the loaded manifests. */
  readonly app: string;
  /** Human name, shown on the auth server's pages. */
  readonly name: string;
  /** resource name -> its declaration. At least one. */
  readonly resources: Readonly<Record<string, ManifestResource>>;
  /**
   * Grants to Bouncer's organization roles. Only permissions this manifest itself declares;
   * a manifest never widens another app's resources. An empty object means every permission
   * is machine-only (as `usage:write` is, SPEC 18).
   */
  readonly roles: Readonly<Partial<Record<ManifestRole, readonly Permission[]>>>;
}

/** A manifest failed strict validation. The message names the file and the problem. */
export class ManifestError extends Error {
  override name = "ManifestError";
  constructor(source: string, problem: string) {
    super(`${source}: ${problem}`);
  }
}

// ---------------------------------------------------------------------------------------
// Parsing.

const TOP_FIELDS = new Set(["$schema", "app", "name", "resources", "roles"]);
const RESOURCE_FIELDS = new Set(["description", "actions"]);

/**
 * Parses one manifest, rejecting anything unknown or malformed. `source` names the file in
 * error messages, so a deployment failure says which copy is bad. Throws `ManifestError`.
 */
export function parseManifest(value: unknown, source: string): PermissionManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ManifestError(source, "the manifest must be a JSON object");
  }
  for (const key of Object.keys(value)) {
    if (!TOP_FIELDS.has(key)) throw new ManifestError(source, `unknown field "${key}"`);
  }
  const record = value as Record<string, unknown>;
  if ("$schema" in record && typeof record.$schema !== "string") {
    throw new ManifestError(source, '"$schema" must be a string');
  }
  const app = readSlug(record.app, "app", source);
  const name = nonEmpty(record.name);
  if (name === null) throw new ManifestError(source, '"name" must be a non-empty string');
  const resources = readResources(record.resources, source);
  const roles = readRoles(record.roles, resources, source);
  return { app, name, resources, roles };
}

function readSlug(value: unknown, field: string, source: string): string {
  if (typeof value !== "string" || !isPermissionPart(value)) {
    throw new ManifestError(source, `"${field}" must be a lowercase slug such as "paparazzi"`);
  }
  return value;
}

/** A non-empty string, or null. */
function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function readResources(value: unknown, source: string): Readonly<Record<string, ManifestResource>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ManifestError(source, '"resources" must be an object');
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    throw new ManifestError(source, '"resources" must declare at least one resource');
  }
  const result: Record<string, ManifestResource> = {};
  for (const [resource, declaration] of entries) {
    if (RESERVED_RESOURCES.includes(resource)) {
      throw new ManifestError(
        source,
        `resource "${resource}" is reserved by Better Auth's organization statements`,
      );
    }
    if (!isPermissionPart(resource)) {
      throw new ManifestError(source, `resource name "${resource}" must be a lowercase slug`);
    }
    // A prototype key ("constructor" passes the slug check) would collide with the
    // prototype in every `Record<string, ...>` the resource name becomes a key of, so
    // it is rejected here rather than crashing or misbehaving later.
    if (Object.hasOwn(Object.prototype, resource)) {
      throw new ManifestError(source, `resource name "${resource}" is a JavaScript prototype key`);
    }
    if (typeof declaration !== "object" || declaration === null || Array.isArray(declaration)) {
      throw new ManifestError(source, `resource "${resource}" must be an object`);
    }
    for (const key of Object.keys(declaration)) {
      if (!RESOURCE_FIELDS.has(key)) {
        throw new ManifestError(source, `resource "${resource}" has unknown field "${key}"`);
      }
    }
    const description = nonEmpty((declaration as Record<string, unknown>).description);
    if (description === null) {
      throw new ManifestError(source, `resource "${resource}" needs a non-empty description`);
    }
    const actions = readActions((declaration as Record<string, unknown>).actions, resource, source);
    result[resource] = { description, actions };
  }
  return result;
}

function readActions(
  value: unknown,
  resource: string,
  source: string,
): Readonly<Record<string, string>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ManifestError(source, `resource "${resource}" must declare "actions"`);
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    throw new ManifestError(source, `resource "${resource}" must declare at least one action`);
  }
  const result: Record<string, string> = {};
  for (const [action, description] of entries) {
    if (!isPermissionPart(action)) {
      throw new ManifestError(source, `action "${action}" must be a lowercase slug`);
    }
    const text = nonEmpty(description);
    if (text === null) {
      throw new ManifestError(
        source,
        `the description of "${resource}:${action}" must be a non-empty string`,
      );
    }
    result[action] = text;
  }
  return result;
}

function readRoles(
  value: unknown,
  resources: Readonly<Record<string, ManifestResource>>,
  source: string,
): Readonly<Partial<Record<ManifestRole, readonly Permission[]>>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ManifestError(source, '"roles" must be an object');
  }
  const result: Partial<Record<ManifestRole, readonly Permission[]>> = {};
  for (const [role, grants] of Object.entries(value)) {
    if (!(MANIFEST_ROLES as readonly string[]).includes(role)) {
      throw new ManifestError(
        source,
        `roles may grant to ${MANIFEST_ROLES.join(", ")}, got "${role}"`,
      );
    }
    if (!Array.isArray(grants)) {
      throw new ManifestError(source, `roles.${role} must be an array of permissions`);
    }
    const permissions: Permission[] = [];
    for (const grant of grants) {
      if (typeof grant !== "string" || !isPermission(grant)) {
        throw new ManifestError(source, `roles.${role} grants malformed permission "${grant}"`);
      }
      const separator = grant.indexOf(":");
      const resource = grant.slice(0, separator);
      const action = grant.slice(separator + 1);
      const declaration = Object.hasOwn(resources, resource) ? resources[resource] : undefined;
      if (declaration === undefined || !Object.hasOwn(declaration.actions, action)) {
        throw new ManifestError(
          source,
          `roles.${role} grants "${grant}", which this manifest does not declare`,
        );
      }
      permissions.push(grant);
    }
    result[role as ManifestRole] = permissions;
  }
  return result;
}

// ---------------------------------------------------------------------------------------
// Merging.

/** A parsed manifest with the file it came from, so merge errors name the copy. */
export interface ManifestInput {
  readonly source: string;
  readonly manifest: PermissionManifest;
}

/**
 * The merged permission vocabulary of one deployment: what the auth server builds its roles,
 * scopes and key rules from. Resources are strings read from data, checked by
 * `parseManifest` and `buildVocabulary` and by the tests that load every manifest.
 */
export interface Vocabulary {
  /** resource -> its actions, every loaded manifest merged. */
  readonly catalog: Readonly<Record<string, readonly string[]>>;
  /** resource -> its one-line description. */
  readonly resourceDescriptions: Readonly<Record<string, string>>;
  /** "resource:action" -> its one-line description, for the consent and keys pages. */
  readonly descriptions: Readonly<Record<string, string>>;
  /** role -> the union of every manifest's grants, sorted. Always all three roles. */
  readonly rolePermissions: Readonly<Record<string, readonly Permission[]>>;
  /** Every "resource:action", sorted. */
  readonly permissions: readonly Permission[];
}

/**
 * Merges Bouncer's own manifest with the accepted app manifests. Throws `ManifestError`
 * when an app claims Bouncer's app id, when two manifests declare the same resource (or
 * one of Bouncer's own), or when two app manifests share an app id. The caller has already
 * parsed each file; this checks how they fit together, which parsing one file cannot.
 */
export function buildVocabulary(
  bouncer: ManifestInput,
  apps: readonly ManifestInput[],
): Vocabulary {
  if (bouncer.manifest.app !== BOUNCER_APP) {
    throw new ManifestError(bouncer.source, 'the built-in manifest must declare app "bouncer"');
  }
  const catalog: Record<string, readonly string[]> = {};
  const resourceDescriptions: Record<string, string> = {};
  const descriptions: Record<string, string> = {};
  const rolePermissions: Record<ManifestRole, Permission[]> = {
    owner: [],
    admin: [],
    member: [],
  };

  const seenApps = new Set<string>();
  const seenResources = new Map<string, string>();
  for (const { source, manifest } of [bouncer, ...apps]) {
    if (manifest.app === BOUNCER_APP && source !== bouncer.source) {
      throw new ManifestError(source, "only the built-in manifest may declare app bouncer");
    }
    if (seenApps.has(manifest.app)) {
      throw new ManifestError(source, `two manifests declare app "${manifest.app}"`);
    }
    seenApps.add(manifest.app);
    for (const [resource, declaration] of Object.entries(manifest.resources)) {
      const owner = seenResources.get(resource);
      if (owner !== undefined) {
        throw new ManifestError(
          source,
          `resource "${resource}" is already declared by app "${owner}"`,
        );
      }
      seenResources.set(resource, manifest.app);
      catalog[resource] = Object.keys(declaration.actions);
      resourceDescriptions[resource] = declaration.description;
      for (const [action, description] of Object.entries(declaration.actions)) {
        descriptions[`${resource}:${action}`] = description;
      }
    }
    for (const role of MANIFEST_ROLES) {
      const grants = manifest.roles[role];
      if (grants === undefined) continue;
      rolePermissions[role].push(...grants);
    }
  }

  const permissions = Object.entries(catalog)
    .flatMap(([resource, actions]) =>
      actions.map((action) => `${resource}:${action}` as Permission),
    )
    .sort();
  const sortedRoles: Record<string, readonly Permission[]> = {};
  for (const role of MANIFEST_ROLES) {
    sortedRoles[role] = [...new Set(rolePermissions[role])].sort();
  }
  return { catalog, resourceDescriptions, descriptions, rolePermissions: sortedRoles, permissions };
}
