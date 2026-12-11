import { describe, expect, it } from "vite-plus/test";
import {
  can,
  fromStatements,
  intersectPermissions,
  isCatalogPermission,
  isPermission,
  type Principal,
  permissionsForRoles,
  rolePermissions,
  toStatements,
} from "../src/index.ts";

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

describe("role map", () => {
  it("only grants well-formed permissions from the catalog", () => {
    for (const permissions of Object.values(rolePermissions)) {
      for (const permission of permissions) {
        expect(isPermission(permission)).toBe(true);
        expect(isCatalogPermission(permission)).toBe(true);
      }
    }
  });
});

describe("usage:write", () => {
  it("is a scope that no role grants, so only a machine client can hold it", () => {
    expect(isCatalogPermission("usage:write")).toBe(true);
    expect(permissionsForRoles(Object.keys(rolePermissions))).not.toContain("usage:write");
    expect(permissionsForRoles(["member"])).not.toContain("billing:read");
  });
});

describe("textures", () => {
  it("grants read and convert to owners, admins and members", () => {
    for (const role of ["owner", "admin", "member"]) {
      expect(permissionsForRoles([role])).toEqual(
        expect.arrayContaining(["textures:read", "textures:convert"]),
      );
    }
    expect(isCatalogPermission("textures:read")).toBe(true);
    expect(isCatalogPermission("textures:convert")).toBe(true);
    expect(isCatalogPermission("textures:delete")).toBe(false);
  });
});

describe("isCatalogPermission", () => {
  it("knows resources and actions", () => {
    expect(isCatalogPermission("demo:read")).toBe(true);
    expect(isCatalogPermission("demo:delete")).toBe(false);
    expect(isCatalogPermission("files:read")).toBe(false);
    expect(isCatalogPermission("demo")).toBe(false);
    // Inherited object keys are not resources.
    expect(isCatalogPermission("constructor:read")).toBe(false);
  });
});

describe("permissionsForRoles", () => {
  it("unions, sorts and removes duplicates", () => {
    expect(permissionsForRoles(["member", "admin"])).toEqual([
      "billing:manage",
      "billing:read",
      "demo:read",
      "demo:write",
      "textures:convert",
      "textures:read",
    ]);
    expect(permissionsForRoles(["member"])).toEqual([
      "demo:read",
      "textures:convert",
      "textures:read",
    ]);
  });

  it("ignores unknown roles", () => {
    expect(permissionsForRoles([])).toEqual([]);
    expect(permissionsForRoles(["superuser", "toString"])).toEqual([]);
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

describe("statements", () => {
  it("round-trips through Better Auth's shape", () => {
    expect(toStatements(["demo:read", "demo:write"])).toEqual({ demo: ["read", "write"] });
    expect(fromStatements({ demo: ["write", "read", "read"] })).toEqual([
      "demo:read",
      "demo:write",
    ]);
  });

  it("drops anything outside the catalog or malformed", () => {
    expect(fromStatements({ demo: ["read", "delete", 7], files: ["read"] })).toEqual(["demo:read"]);
    expect(fromStatements(null)).toEqual([]);
    expect(fromStatements("demo:read")).toEqual([]);
    expect(fromStatements({ demo: "read" })).toEqual([]);
  });
});

describe("intersectPermissions", () => {
  it("keeps only shared permissions", () => {
    expect(intersectPermissions(["demo:read", "demo:write"], ["demo:read"])).toEqual(["demo:read"]);
    expect(intersectPermissions(["demo:write"], [])).toEqual([]);
  });
});
