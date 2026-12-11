import { describe, expect, it } from "vite-plus/test";
import { chooseMembership, parseRoles, sessionPrincipal } from "../server/services/principal.ts";

const a = { organizationId: "org-a", role: "owner" };
const b = { organizationId: "org-b", role: "member" };

describe("chooseMembership", () => {
  it("uses the active organization", () => {
    expect(chooseMembership("org-b", [a, b])).toBe(b);
  });

  it("falls back to the only organization", () => {
    expect(chooseMembership(null, [a])).toBe(a);
    expect(chooseMembership(undefined, [a])).toBe(a);
  });

  it("picks none when ambiguous, absent or stale", () => {
    expect(chooseMembership(null, [a, b])).toBeNull();
    expect(chooseMembership(null, [])).toBeNull();
    expect(chooseMembership("org-gone", [a])).toBeNull();
  });
});

describe("parseRoles", () => {
  it("splits Better Auth's comma-separated roles", () => {
    expect(parseRoles("admin, member")).toEqual(["admin", "member"]);
    expect(parseRoles("")).toEqual([]);
  });
});

describe("sessionPrincipal", () => {
  it("maps roles to permissions through core", () => {
    expect(
      sessionPrincipal({ id: "s1", activeOrganizationId: "org-b" }, { id: "u1", name: "Ada" }, [
        a,
        b,
      ]),
    ).toEqual({
      id: "u1",
      name: "Ada",
      kind: "user",
      credentialKind: "session",
      credentialId: "s1",
      ownerUserId: null,
      orgId: "org-b",
      roles: ["member"],
      permissions: ["demo:read", "textures:convert", "textures:read"],
    });
  });

  it("has no roles or permissions without an organization", () => {
    const principal = sessionPrincipal({ id: "s1" }, { id: "u1", name: "" }, [a, b]);
    expect(principal.name).toBeNull();
    expect(principal.orgId).toBeNull();
    expect(principal.roles).toEqual([]);
    expect(principal.permissions).toEqual([]);
  });
});
