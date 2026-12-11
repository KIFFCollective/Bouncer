// Bouncer's registered Mastodon apps (M6 S5), one row per instance and redirect URI in
// D1. The client secret is encrypted with the auth secret, so a copy of the database alone
// does not hold it. If the auth secret changes, the stored secret no longer decrypts; the
// row is then dropped and a new app is registered on the next sign-in.

import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, db, eq } from "void/db";
import { mastodonApp } from "../../db/schema.ts";
import type { MastodonApp, MastodonAppStore } from "../mastodon-config.ts";

export function d1MastodonApps(secret: string): MastodonAppStore {
  const where = (host: string, redirectUri: string) =>
    and(eq(mastodonApp.host, host), eq(mastodonApp.redirectUri, redirectUri));

  const store: MastodonAppStore = {
    async get(host, redirectUri) {
      const [row] = await db.select().from(mastodonApp).where(where(host, redirectUri)).limit(1);
      if (row === undefined) return null;
      let clientSecret: string;
      try {
        clientSecret = await symmetricDecrypt({ key: secret, data: row.clientSecret });
      } catch {
        clientSecret = "";
      }
      if (clientSecret === "") {
        await store.remove(host, redirectUri);
        return null;
      }
      return { host, redirectUri, clientId: row.clientId, clientSecret };
    },
    async add(app: MastodonApp) {
      // The first app stored wins, so racing first sign-ins all use the same one.
      await db
        .insert(mastodonApp)
        .values({
          host: app.host,
          redirectUri: app.redirectUri,
          clientId: app.clientId,
          clientSecret: await symmetricEncrypt({ key: secret, data: app.clientSecret }),
        })
        .onConflictDoNothing();
      return (await store.get(app.host, app.redirectUri)) ?? app;
    },
    async remove(host, redirectUri) {
      await db.delete(mastodonApp).where(where(host, redirectUri));
    },
  };
  return store;
}
