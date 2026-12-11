// Turns a signed-in session into the Principal that apps receive through the kit (SPEC 9
// and 10). Apps never read this server's database (D4); they call /api/principal.

import { permissionsForRoles, type Principal } from "@kiffcollective/bouncer-core";
import type { BouncerAuth } from "../void-auth.ts";
import { vocabulary } from "../permissions.ts";

export interface Membership {
  readonly organizationId: string;
  /** Better Auth stores several roles as one comma-separated string, for example `admin,member`. */
  readonly role: string;
}

/**
 * Which organization a session acts for: the active organization when it is set, or the
 * only organization when the user belongs to exactly one. Otherwise none, so the
 * principal has no roles. A stale active organization the user has left gives none too.
 */
export function chooseMembership(
  activeOrganizationId: string | null | undefined,
  memberships: readonly Membership[],
): Membership | null {
  if (activeOrganizationId !== null && activeOrganizationId !== undefined) {
    return memberships.find((m) => m.organizationId === activeOrganizationId) ?? null;
  }
  return memberships.length === 1 ? (memberships[0] ?? null) : null;
}

export function parseRoles(role: string): string[] {
  return role
    .split(",")
    .map((r) => r.trim())
    .filter((r) => r !== "");
}

/** Builds a session principal. Permissions come from the deployment's vocabulary (D49). */
export function sessionPrincipal(
  session: { readonly id: string; readonly activeOrganizationId?: string | null | undefined },
  user: { readonly id: string; readonly name: string },
  memberships: readonly Membership[],
): Principal {
  const membership = chooseMembership(session.activeOrganizationId, memberships);
  const roles = membership === null ? [] : parseRoles(membership.role);
  return {
    id: user.id,
    name: user.name.trim() === "" ? null : user.name,
    kind: "user",
    credentialKind: "session",
    credentialId: session.id,
    ownerUserId: null,
    orgId: membership?.organizationId ?? null,
    roles,
    permissions: permissionsForRoles(vocabulary, roles),
  };
}

/** Reads the user's memberships straight from the adapter: one query, no extra API calls. */
export async function listMemberships(auth: BouncerAuth, userId: string): Promise<Membership[]> {
  const context = await auth.$context;
  const rows = await context.adapter.findMany<Membership>({
    model: "member",
    where: [{ field: "userId", value: userId }],
  });
  return rows.map((row) => ({ organizationId: row.organizationId, role: row.role }));
}
