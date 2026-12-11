import type { Permission } from "./principal.ts";

/** One part of a permission: lowercase letters, digits, `-` and `_`, starting with a letter. */
const PART = /^[a-z][a-z0-9_-]*$/;

/** True when `value` is a valid resource or action name (manifests use the same rule). */
export function isPermissionPart(value: string): boolean {
  return PART.test(value);
}

/**
 * Splits `resource:action` into its parts. Returns null for anything else, so callers
 * treat malformed scopes as no permission at all.
 */
export function parsePermission(value: string): { resource: string; action: string } | null {
  const parts = value.split(":");
  if (parts.length !== 2) return null;
  const [resource, action] = parts as [string, string];
  if (!PART.test(resource) || !PART.test(action)) return null;
  return { resource, action };
}

export function isPermission(value: string): value is Permission {
  return parsePermission(value) !== null;
}
