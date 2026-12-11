// API keys (SPEC 9 and 10, D16): create, list, revoke, and turn a presented key into a
// Principal. Better Auth's API key plugin stores and checks the keys; this file decides
// who may hold which permissions, and writes the audit trail.

import {
  fromStatements,
  type Permission,
  type Principal,
  toStatements,
} from "@kiffcollective/bouncer-core";
import { isAPIError } from "better-auth/api";
import { MAX_KEY_DAYS, ORG_KEYS, USER_KEYS } from "../api-key-config.ts";
import type { BouncerAuth } from "../void-auth.ts";
import { vocabulary } from "../permissions.ts";
import { AccountError } from "./accounts.ts";
import { recordAudit } from "./audit.ts";
import {
  canManageOrgKeys,
  grantablePermissions,
  type KeyOwner,
  type KeyRecord,
  keyOrgId,
  keyPrincipal,
  type KeySummary,
  summarize,
} from "../key-rules.ts";
import { listMemberships, type Membership } from "./principal.ts";

// ---------------------------------------------------------------------------------------
// Calls into Better Auth.

export type KeyCheck =
  | { readonly principal: Principal; readonly status: 200 }
  | { readonly principal: null; readonly status: 401 | 429 };

/** Verifies a presented key and builds its principal. The key itself is never logged. */
export async function verifyKey(auth: BouncerAuth, key: string): Promise<KeyCheck> {
  const result = await auth.api.verifyApiKey({ body: { key } });
  if (!result.valid || result.key === null) {
    return { principal: null, status: result.error?.code === "RATE_LIMITED" ? 429 : 401 };
  }
  const record = result.key as KeyRecord;
  const context = await auth.$context;
  const orgId = keyOrgId(record);
  let owner: { id: string; name: string } | null = null;
  let ownerMemberships: Membership[] = [];
  let orgExists = false;
  if (record.configId === ORG_KEYS) {
    orgExists =
      (await context.adapter.findOne({
        model: "organization",
        where: [{ field: "id", value: record.referenceId }],
      })) !== null;
  } else {
    const user = await context.internalAdapter.findUserById(record.referenceId);
    if (user !== null) {
      owner = { id: user.id, name: user.name };
      ownerMemberships = orgId === null ? [] : await listMemberships(auth, user.id);
    }
  }
  const principal = keyPrincipal(record, { owner, ownerMemberships, orgExists });
  return principal === null ? { principal: null, status: 401 } : { principal, status: 200 };
}

export interface CreateKeyInput {
  readonly owner: KeyOwner;
  readonly organizationId: string;
  readonly name: string;
  readonly permissions: readonly string[];
  readonly expiresInDays: number | null;
}

/**
 * Creates a key and returns the full key. This is the only time it exists in plain text:
 * the plugin stores a SHA-256 hash and the first characters (SPEC 12).
 */
export async function createKey(
  auth: BouncerAuth,
  actor: { readonly id: string },
  input: CreateKeyInput,
): Promise<{ id: string; key: string; name: string }> {
  const memberships = await listMemberships(auth, actor.id);
  const membership = memberships.find((m) => m.organizationId === input.organizationId) ?? null;
  if (membership === null) {
    throw new AccountError("organizationId", "You are not a member of that organization.");
  }
  if (input.owner === "org" && !canManageOrgKeys(membership)) {
    throw new AccountError("owner", "Only owners and admins can create organization keys.");
  }
  const requested = fromStatements(
    vocabulary,
    toStatements(input.permissions.filter(isPermissionString)),
  );
  if (requested.length === 0 || requested.length !== new Set(input.permissions).size) {
    throw new AccountError("permissions", "Choose at least one permission from the list.");
  }
  const grantable = new Set(grantablePermissions(membership));
  if (!requested.every((p) => grantable.has(p))) {
    throw new AccountError("permissions", "A key cannot have permissions you do not have.");
  }
  if (
    input.expiresInDays !== null &&
    (!Number.isInteger(input.expiresInDays) ||
      input.expiresInDays < 1 ||
      input.expiresInDays > MAX_KEY_DAYS)
  ) {
    throw new AccountError("expiresInDays", `Choose between 1 and ${MAX_KEY_DAYS} days.`);
  }

  // Called without request headers, so Better Auth treats it as a trusted server call and
  // accepts `userId` and `permissions`, which browsers may not set themselves.
  const created = await withKeyErrors(() =>
    auth.api.createApiKey({
      body: {
        configId: input.owner === "org" ? ORG_KEYS : USER_KEYS,
        name: input.name,
        userId: actor.id,
        permissions: toStatements(requested),
        ...(input.owner === "org"
          ? { organizationId: input.organizationId }
          : { metadata: { orgId: input.organizationId } }),
        ...(input.expiresInDays === null ? {} : { expiresIn: input.expiresInDays * 86_400 }),
      },
    }),
  );

  await recordAudit({
    action: "api_key.create",
    actorUserId: actor.id,
    orgId: input.organizationId,
    targetId: created.id,
    detail: { name: input.name, owner: input.owner, permissions: requested },
  });
  return { id: created.id, key: created.key, name: input.name };
}

/** The user's own keys, and the keys of every organization they manage. */
export async function listKeys(
  auth: BouncerAuth,
  headers: Headers,
  manageableOrgIds: readonly string[],
): Promise<{ userKeys: KeySummary[]; orgKeys: KeySummary[] }> {
  const [mine, ...perOrg] = await Promise.all([
    auth.api.listApiKeys({ headers, query: { configId: USER_KEYS } }),
    ...manageableOrgIds.map((organizationId) =>
      auth.api.listApiKeys({ headers, query: { configId: ORG_KEYS, organizationId } }),
    ),
  ]);
  return {
    userKeys: (mine?.apiKeys ?? []).map((k) => summarize(k as KeyRecord)),
    orgKeys: perOrg.flatMap((page) => (page?.apiKeys ?? []).map((k) => summarize(k as KeyRecord))),
  };
}

/** Revokes (deletes) a key the actor owns, or an organization key they manage. */
export async function revokeKey(
  auth: BouncerAuth,
  actor: { readonly id: string },
  headers: Headers,
  keyId: string,
): Promise<void> {
  const context = await auth.$context;
  const record = await context.adapter.findOne<KeyRecord>({
    model: "apikey",
    where: [{ field: "id", value: keyId }],
  });
  if (record === null) throw new AccountError("keyId", "That key no longer exists.");

  if (record.configId === ORG_KEYS) {
    const memberships = await listMemberships(auth, actor.id);
    const membership = memberships.find((m) => m.organizationId === record.referenceId) ?? null;
    if (!canManageOrgKeys(membership)) {
      throw new AccountError("keyId", "Only owners and admins can revoke organization keys.");
    }
  } else if (record.referenceId !== actor.id) {
    // Same message as a missing key, so key ids of other users reveal nothing.
    throw new AccountError("keyId", "That key no longer exists.");
  }

  // Better Auth checks ownership again from the session.
  await withKeyErrors(() =>
    auth.api.deleteApiKey({ body: { keyId, configId: record.configId }, headers }),
  );
  await recordAudit({
    action: "api_key.revoke",
    actorUserId: actor.id,
    orgId: keyOrgId(record),
    targetId: keyId,
    detail: { name: record.name ?? "", owner: record.configId === ORG_KEYS ? "org" : "user" },
  });
}

// ---------------------------------------------------------------------------------------

function isPermissionString(value: string): value is Permission {
  return /^[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$/.test(value);
}

/** Turns Better Auth's expected refusals into a form error; real faults are rethrown. */
async function withKeyErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500) {
      throw new AccountError("name", error.body?.message ?? error.message);
    }
    throw error;
  }
}
