import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { MAX_KEY_DAYS } from "../server/api-key-config.ts";
import { withFormErrors } from "../server/page-helpers.ts";
import { canManageOrgKeys, grantablePermissions } from "../server/key-rules.ts";
import { vocabulary } from "../server/permissions.ts";
import { listKeys, revokeKey } from "../server/services/api-keys.ts";
import { recentAudit } from "../server/services/audit.ts";
import { listMemberships } from "../server/services/principal.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

// API keys for scripts and CLIs (SPEC 8). Creating a key goes through POST /api/keys,
// because the full key must reach the browser once and page actions cannot return data.
export const loader = defineHandler(async (c) => {
  const user = getUser();
  if (user === null) return c.redirect("/login");
  const auth = getAuth(c);
  const headers = c.req.raw.headers;
  const [organizations, memberships] = await Promise.all([
    auth.api.listOrganizations({ headers }),
    listMemberships(auth, user.id),
  ]);
  const names = new Map(organizations.map((o) => [o.id, o.name]));
  const orgs = memberships.map((m) => ({
    id: m.organizationId,
    name: names.get(m.organizationId) ?? m.organizationId,
    role: m.role,
    grantable: grantablePermissions(m),
    canManageKeys: canManageOrgKeys(m),
  }));
  const managed = orgs.filter((o) => o.canManageKeys).map((o) => o.id);
  const [keys, activity] = await Promise.all([
    listKeys(auth, headers, managed),
    recentAudit(user.id, managed),
  ]);
  // Each permission's one-line description, from the manifests (D49), so a person grants
  // keys with human text instead of bare scopes.
  return {
    orgs,
    ...keys,
    activity,
    maxKeyDays: MAX_KEY_DAYS,
    descriptions: vocabulary.descriptions,
  };
});

export const actions = {
  revoke: defineHandler.withValidator({
    body: z.object({ keyId: z.string().min(1).max(200) }),
  })(async (c, { body }) => {
    const user = getUser();
    if (user === null) return c.redirect("/login");
    await withFormErrors(() => revokeKey(getAuth(c), user, c.req.raw.headers, body.keyId));
    return undefined;
  }),
};
