import { describe, expect, it } from "vite-plus/test";
import {
  buildVocabulary,
  can,
  fromStatements,
  intersectPermissions,
  isCatalogPermission,
  isPermission,
  type ManifestInput,
  parsePermission,
  type Principal,
  permissionsForRoles,
  toStatements,
  type Vocabulary,
} from "../src/index.ts";

// A small vocabulary in the tests' own terms, so the helpers are checked against data, the
// same way the auth server now consumes them.
const vocabulary: Vocabulary = buildVocabulary(
  {
    source: "bouncer.json",
    manifest: {
      app: "bouncer",
      name: "Bouncer",
      resources: {
        billing: {
          description: "Plans and balances.",
          actions: { read: "See the plan.", manage: "Assign plans." },
        },
        usage: {
          description: "Usage writes.",
          actions: { write: "Record usage. Machine clients only." },
        },
      },
      roles: { owner: ["billing:read", "billing:manage"], admin: ["billing:read"] },
    },
  },
  [
    {
      source: "demo.json",
      manifest: {
        app: "demo",
        name: "Demo app",
        resources: {
          demo: {
            description: "The example app.",
            actions: { read: "See the page.", write: "Post to the route." },
          },
        },
        roles: { owner: ["demo:read", "demo:write"], admin: ["demo:read"], member: ["demo:read"] },
      },
    },
  ] satisfies readonly ManifestInput[],
);

function principal(permissions: Principal["permissions"]): Principal {
  return {
    id: "user-1",
    name: "Ada",
    kind: "user",
    credentialKind: "session",
    credentialId: "session-1",
    ownerUserId: null,
    orgId: "org-1",
    roles: ["member"],
    permissions,
  };
}

describe("the vocabulary", () => {
  it("only lists well-formed permissions", () => {
    for (const permissions of Object.values(vocabulary.rolePermissions)) {
      for (const permission of permissions) {
        expect(isPermission(permission)).toBe(true);
        expect(isCatalogPermission(vocabulary, permission)).toBe(true);
      }
    }
  });

  it("keeps machine-only permissions out of every role", () => {
    expect(isCatalogPermission(vocabulary, "usage:write")).toBe(true);
    expect(permissionsForRoles(vocabulary, Object.keys(vocabulary.rolePermissions))).not.toContain(
      "usage:write",
    );
    expect(permissionsForRoles(vocabulary, ["member"])).not.toContain("billing:read");
  });
});

describe("isCatalogPermission", () => {
  it("knows resources and actions", () => {
    expect(isCatalogPermission(vocabulary, "demo:read")).toBe(true);
    expect(isCatalogPermission(vocabulary, "demo:delete")).toBe(false);
    expect(isCatalogPermission(vocabulary, "files:read")).toBe(false);
    expect(isCatalogPermission(vocabulary, "demo")).toBe(false);
    // Inherited object keys are not resources.
    expect(isCatalogPermission(vocabulary, "constructor:read")).toBe(false);
  });
});

describe("permissionsForRoles", () => {
  it("unions, sorts and removes duplicates", () => {
    expect(permissionsForRoles(vocabulary, ["member", "owner"])).toEqual([
      "billing:manage",
      "billing:read",
      "demo:read",
      "demo:write",
    ]);
    expect(permissionsForRoles(vocabulary, ["member"])).toEqual(["demo:read"]);
  });

  it("ignores unknown roles", () => {
    expect(permissionsForRoles(vocabulary, [])).toEqual([]);
    expect(permissionsForRoles(vocabulary, ["superuser", "toString"])).toEqual([]);
  });
});

describe("can", () => {
  it("checks the principal's permissions", () => {
    const member = principal(["demo:read"]);
    expect(can(member, "demo", "read")).toBe(true);
    expect(can(member, "demo", "write")).toBe(false);
  });

  it("denies a missing principal", () => {
    expect(can(null, "demo", "read")).toBe(false);
  });
});

describe("parsePermission", () => {
  it("splits a permission and refuses anything else", () => {
    expect(parsePermission("demo:read")).toEqual({ resource: "demo", action: "read" });
    expect(parsePermission("demo:read:write")).toBeNull();
    expect(parsePermission("demo")).toBeNull();
    expect(parsePermission("Demo:read")).toBeNull();
  });
});

describe("statements", () => {
  it("round-trips through Better Auth's shape", () => {
    expect(toStatements(["demo:read", "demo:write"])).toEqual({ demo: ["read", "write"] });
    expect(fromStatements(vocabulary, { demo: ["write", "read", "read"] })).toEqual([
      "demo:read",
      "demo:write",
    ]);
  });

  it("drops anything outside the vocabulary or malformed", () => {
    expect(fromStatements(vocabulary, { demo: ["read", "delete", 7], files: ["read"] })).toEqual([
      "demo:read",
    ]);
    expect(fromStatements(vocabulary, null)).toEqual([]);
    expect(fromStatements(vocabulary, "demo:read")).toEqual([]);
    expect(fromStatements(vocabulary, { demo: "read" })).toEqual([]);
  });

  it("drops a permission a removed manifest used to declare (fail closed)", () => {
    expect(fromStatements(vocabulary, { textures: ["read"] })).toEqual([]);
  });

  it("groups a prototype-key resource as its own key, not the prototype's", () => {
    // "constructor:read" is well-formed, so user input can reach `toStatements`
    // (createKey). The old `??=` form found `Object.prototype.constructor` and
    // crashed on `.push`; an own key must be created instead.
    expect(toStatements(["constructor:read", "constructor:write", "demo:read"])).toEqual({
      constructor: ["read", "write"],
      demo: ["read"],
    });
    expect(fromStatements(vocabulary, { constructor: ["read"] })).toEqual([]);
  });
});

describe("intersectPermissions", () => {
  it("keeps only shared permissions", () => {
    expect(intersectPermissions(["demo:read", "demo:write"], ["demo:read"])).toEqual(["demo:read"]);
    expect(intersectPermissions(["demo:write"], [])).toEqual([]);
  });
});
