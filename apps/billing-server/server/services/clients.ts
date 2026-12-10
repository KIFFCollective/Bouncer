// Which app each machine client belongs to (SPEC 18, least privilege). The operator keeps
// this list; a token alone says nothing about meters.

import type { SqlDb } from "../db.ts";

/** An app's meters are the ones that start with its name and a dot. */
export function ownsMeter(app: string, meter: string): boolean {
  return app !== "" && meter.startsWith(`${app}.`);
}

/** The app a client is registered to, or null: it may then use nothing. */
export async function appOfClient(db: SqlDb, clientId: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT app FROM app_client WHERE client_id = ?`)
    .bind(clientId)
    .first<{ app: string }>();
  return row?.app ?? null;
}

export async function registerClient(
  context: { db: SqlDb; now: number },
  actorUserId: string,
  input: { clientId: string; app: string },
): Promise<void> {
  const { db, now } = context;
  await db.batch([
    db
      .prepare(
        `INSERT INTO app_client (client_id, app, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (client_id) DO UPDATE SET app = excluded.app,
           updated_at = excluded.updated_at`,
      )
      .bind(input.clientId, input.app, now),
    db
      .prepare(
        `INSERT INTO audit_event (created_at, action, actor_user_id, detail)
         VALUES (?, 'client.register', ?, ?)`,
      )
      .bind(now, actorUserId, JSON.stringify(input)),
  ]);
}

/** Cuts a client off at once, even while its token is still valid. */
export async function removeClient(
  context: { db: SqlDb; now: number },
  actorUserId: string,
  clientId: string,
): Promise<void> {
  const { db, now } = context;
  await db.batch([
    db.prepare(`DELETE FROM app_client WHERE client_id = ?`).bind(clientId),
    db
      .prepare(
        `INSERT INTO audit_event (created_at, action, actor_user_id, detail)
         VALUES (?, 'client.remove', ?, ?)`,
      )
      .bind(now, actorUserId, JSON.stringify({ clientId })),
  ]);
}

export async function listClients(db: SqlDb): Promise<{ clientId: string; app: string }[]> {
  const { results } = await db
    .prepare(`SELECT client_id AS clientId, app FROM app_client ORDER BY app, client_id`)
    .all<{ clientId: string; app: string }>();
  return results;
}
