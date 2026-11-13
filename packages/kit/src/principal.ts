import { isPermission, type Principal } from "@kiffcollective/bouncer-core";

const KINDS = new Set(["user", "apiKey", "client"]);
const CREDENTIAL_KINDS = new Set(["session", "apiKey", "accessToken"]);

/**
 * Checks a principal that arrived over the network. Anything unexpected returns null, so
 * a changed or broken auth server fails closed instead of granting access.
 */
export function parsePrincipal(value: unknown): Principal | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!isNonEmptyString(v.id)) return null;
  if (typeof v.kind !== "string" || !KINDS.has(v.kind)) return null;
  if (typeof v.credentialKind !== "string" || !CREDENTIAL_KINDS.has(v.credentialKind)) {
    return null;
  }
  if (!isNonEmptyString(v.credentialId)) return null;
  // Display only, so an auth server too old to send it gives null rather than failing.
  if (v.name !== undefined && v.name !== null && typeof v.name !== "string") return null;
  if (v.ownerUserId !== null && !isNonEmptyString(v.ownerUserId)) return null;
  if (v.orgId !== null && !isNonEmptyString(v.orgId)) return null;
  if (!isStringArray(v.roles)) return null;
  if (!isStringArray(v.permissions) || !v.permissions.every(isPermission)) return null;

  return {
    id: v.id,
    name: typeof v.name === "string" && v.name !== "" ? v.name : null,
    kind: v.kind as Principal["kind"],
    credentialKind: v.credentialKind as Principal["credentialKind"],
    credentialId: v.credentialId,
    ownerUserId: v.ownerUserId,
    orgId: v.orgId,
    roles: [...v.roles],
    permissions: v.permissions.filter(isPermission),
  };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
