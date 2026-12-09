// The audit trail (SPEC 12). Every API key create and revoke, and every sign-in method
// linked or removed (D22), writes one row. Only this
// server's pages can create or revoke keys (Better Auth's key endpoints are disabled), so
// these calls see every change.

import { db, desc, eq, inArray, or } from "void/db";
import { auditEvent } from "../../db/schema.ts";

export type AuditAction = "api_key.create" | "api_key.revoke" | "identity.link" | "identity.unlink";

export interface AuditEntry {
  readonly action: AuditAction;
  readonly actorUserId: string;
  readonly orgId: string | null;
  readonly targetId: string;
  /** Names and permissions only. Never a key, token or cookie. */
  readonly detail: Readonly<Record<string, unknown>>;
}

export interface AuditRecord extends AuditEntry {
  readonly createdAt: string;
}

export async function recordAudit(entry: AuditEntry): Promise<void> {
  await db.insert(auditEvent).values({
    action: entry.action,
    actorUserId: entry.actorUserId,
    orgId: entry.orgId,
    targetId: entry.targetId,
    detail: JSON.stringify(entry.detail),
  });
}

/** Recent events the user did, plus events in the organizations they manage. */
export async function recentAudit(
  actorUserId: string,
  managedOrgIds: readonly string[],
  limit = 20,
): Promise<AuditRecord[]> {
  const mine = eq(auditEvent.actorUserId, actorUserId);
  const rows = await db
    .select()
    .from(auditEvent)
    .where(
      managedOrgIds.length === 0 ? mine : or(mine, inArray(auditEvent.orgId, [...managedOrgIds])),
    )
    .orderBy(desc(auditEvent.id))
    .limit(limit);
  return rows.map((row) => ({
    action: row.action as AuditAction,
    actorUserId: row.actorUserId,
    orgId: row.orgId,
    targetId: row.targetId,
    detail: parseDetail(row.detail),
    createdAt: row.createdAt,
  }));
}

function parseDetail(value: string | null): Record<string, unknown> {
  if (value === null) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
