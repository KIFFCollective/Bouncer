import { describe, expect, it } from "vite-plus/test";
import { ORG_KEYS, USER_KEYS } from "../server/api-key-config.ts";
import {
  canManageOrgKeys,
  grantablePermissions,
  type KeyRecord,
  keyOrgId,
  keyPermissions,
  keyPrincipal,
  summarize,
} from "../server/key-rules.ts";

const owner = { id: "u1", name: "Ada" };
const created = new Date("2026-11-12T10:00:00Z");

function userKey(permissions: unknown, orgId: string | null = "org-a"): KeyRecord {
  return {
    id: "k1",
    configId: USER_KEYS,
    referenceId: "u1",
    name: "ci",
    start: "bnc_ab",
    permissions,
    metadata: orgId === null ? null : JSON.stringify({ orgId }),
    createdAt: created,
    expiresAt: null,
    lastRequest: null,
  };
}

const orgKey: KeyRecord = {
  ...userKey({ demo: ["read", "write"] }),
  id: "k2",
  configId: ORG_KEYS,
  referenceId: "org-a",
  metadata: null,
};

describe("key metadata", () => {
  it("finds the organization of user and org keys", () => {
    expect(keyOrgId(userKey({}))).toBe("org-a");
    expect(keyOrgId(userKey({}, null))).toBeNull();
    expect(keyOrgId({ ...userKey({}), metadata: { orgId: "org-b" } })).toBe("org-b");
    expect(keyOrgId({ ...userKey({}), metadata: "not json" })).toBeNull();
    expect(keyOrgId(orgKey)).toBe("org-a");
  });

  it("reads permissions stored as text or objects, dropping unknown ones", () => {
    expect(keyPermissions(userKey(JSON.stringify({ demo: ["read"] })))).toEqual(["demo:read"]);
    expect(keyPermissions(userKey({ demo: ["read", "nuke"], files: ["read"] }))).toEqual([
      "demo:read",
    ]);
    expect(keyPermissions(userKey(null))).toEqual([]);
  });
});

describe("who may grant what", () => {
  it("grants only the member's own role permissions", () => {
    expect(grantablePermissions({ organizationId: "org-a", role: "member" })).toEqual([
      "demo:read",
      "textures:convert",
      "textures:read",
    ]);
    expect(grantablePermissions(null)).toEqual([]);
  });

  it("lets owners and admins manage organization keys", () => {
    expect(canManageOrgKeys({ organizationId: "org-a", role: "owner" })).toBe(true);
    expect(canManageOrgKeys({ organizationId: "org-a", role: "member,admin" })).toBe(true);
    expect(canManageOrgKeys({ organizationId: "org-a", role: "member" })).toBe(false);
    expect(canManageOrgKeys(null)).toBe(false);
  });
});

describe("keyPrincipal", () => {
  const admin = [{ organizationId: "org-a", role: "admin" }];
  const member = [{ organizationId: "org-a", role: "member" }];

  it("acts as the owner, within the key's organization", () => {
    expect(
      keyPrincipal(userKey({ demo: ["read", "write"] }), {
        owner,
        ownerMemberships: admin,
        orgExists: false,
      }),
    ).toEqual({
      id: "u1",
      name: "Ada",
      kind: "apiKey",
      credentialKind: "apiKey",
      credentialId: "k1",
      ownerUserId: "u1",
      orgId: "org-a",
      roles: ["admin"],
      permissions: ["demo:read", "demo:write"],
    });
  });

  it("narrows a user key when the owner is demoted (SPEC 10)", () => {
    const principal = keyPrincipal(userKey({ demo: ["read", "write"] }), {
      owner,
      ownerMemberships: member,
      orgExists: false,
    });
    expect(principal?.permissions).toEqual(["demo:read"]);
  });

  it("leaves a user key with nothing when the owner left the organization", () => {
    const principal = keyPrincipal(userKey({ demo: ["read"] }), {
      owner,
      ownerMemberships: [{ organizationId: "org-b", role: "owner" }],
      orgExists: false,
    });
    expect(principal?.orgId).toBeNull();
    expect(principal?.roles).toEqual([]);
    expect(principal?.permissions).toEqual([]);
  });

  it("refuses a user key whose owner is gone", () => {
    expect(
      keyPrincipal(userKey({ demo: ["read"] }), {
        owner: null,
        ownerMemberships: [],
        orgExists: false,
      }),
    ).toBeNull();
  });

  it("gives an organization key its own permissions, with no person behind it", () => {
    expect(keyPrincipal(orgKey, { owner: null, ownerMemberships: [], orgExists: true })).toEqual({
      id: "k2",
      name: null,
      kind: "apiKey",
      credentialKind: "apiKey",
      credentialId: "k2",
      ownerUserId: null,
      orgId: "org-a",
      roles: [],
      permissions: ["demo:read", "demo:write"],
    });
  });

  it("refuses an organization key whose organization is gone", () => {
    expect(
      keyPrincipal(orgKey, { owner: null, ownerMemberships: [], orgExists: false }),
    ).toBeNull();
  });

  it("refuses keys from an unknown configuration", () => {
    expect(
      keyPrincipal(
        { ...userKey({ demo: ["read"] }), configId: "other" },
        { owner, ownerMemberships: admin, orgExists: true },
      ),
    ).toBeNull();
  });
});

describe("summarize", () => {
  it("shows the start of the key, never the whole key", () => {
    const summary = summarize(userKey({ demo: ["read"] }));
    expect(summary).toEqual({
      id: "k1",
      name: "ci",
      start: "bnc_ab",
      owner: "user",
      orgId: "org-a",
      permissions: ["demo:read"],
      createdAt: "2026-11-12T10:00:00.000Z",
      expiresAt: null,
      lastUsedAt: null,
    });
    expect(summarize(orgKey).owner).toBe("org");
  });
});
