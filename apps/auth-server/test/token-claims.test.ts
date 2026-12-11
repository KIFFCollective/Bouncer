import { describe, expect, it } from "vite-plus/test";
import { APP_SCOPES } from "../server/oauth-config.ts";
import { machineTokenClaims, userTokenClaims } from "../server/token-claims.ts";

const a = { organizationId: "org-a", role: "admin" };
const b = { organizationId: "org-b", role: "member" };

describe("userTokenClaims", () => {
  it("carries the name, organization, roles and role permissions", () => {
    expect(userTokenClaims({ name: "Ada" }, "org-b", [a, b])).toEqual({
      name: "Ada",
      org_id: "org-b",
      roles: ["member"],
      entitlements: ["demo:read", "textures:convert", "textures:read"],
    });
  });

  it("falls back to the only organization, and to none when unclear", () => {
    expect(userTokenClaims({ name: "Ada" }, null, [a]).org_id).toBe("org-a");
    expect(userTokenClaims({ name: "" }, null, [a, b])).toEqual({
      name: null,
      org_id: null,
      roles: [],
      entitlements: [],
    });
  });
});

describe("machineTokenClaims", () => {
  it("marks client credentials tokens", () => {
    expect(machineTokenClaims()).toEqual({ bouncer_machine: true });
  });
});

describe("APP_SCOPES", () => {
  it("lists every vocabulary permission as a scope", () => {
    expect(APP_SCOPES).toEqual([
      "billing:manage",
      "billing:read",
      "demo:read",
      "demo:write",
      "textures:convert",
      "textures:read",
      "usage:write",
    ]);
  });
});
