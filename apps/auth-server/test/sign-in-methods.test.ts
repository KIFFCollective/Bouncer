import { describe, expect, it } from "vite-plus/test";
import { readOutsideProviders } from "../server/outside-providers.ts";
import {
  decideUnlink,
  linkableProviders,
  linkRefusalMessage,
  methodsRequired,
  STALE_SESSION_MESSAGE,
  unlinkRefusal,
} from "../server/sign-in-methods.ts";

const password = { id: "acc-1", providerId: "credential" };
const google = { id: "acc-2", providerId: "google" };
const github = { id: "acc-3", providerId: "github" };

describe("methodsRequired (D26)", () => {
  it("asks two of organization owners and one of everyone else", () => {
    expect(methodsRequired([])).toBe(1);
    expect(methodsRequired(["member", "admin"])).toBe(1);
    expect(methodsRequired(["admin", "owner"])).toBe(2);
  });
});

describe("decideUnlink", () => {
  it("allows removing a method when enough remain", () => {
    expect(decideUnlink([password, google], "acc-2", ["member"])).toEqual({
      allowed: true,
      method: google,
    });
    expect(decideUnlink([password, google, github], "acc-1", ["owner"])).toEqual({
      allowed: true,
      method: password,
    });
  });

  it("refuses the last method, for every role (D22)", () => {
    expect(decideUnlink([google], "acc-2", [])).toEqual({ allowed: false, reason: "last_method" });
    expect(decideUnlink([password], "acc-1", ["owner"])).toEqual({
      allowed: false,
      reason: "last_method",
    });
  });

  it("refuses dropping an owner below two methods (D26)", () => {
    expect(decideUnlink([password, google], "acc-2", ["member", "owner"])).toEqual({
      allowed: false,
      reason: "role_needs_two",
    });
  });

  it("refuses an account row that is not the user's", () => {
    expect(decideUnlink([password, google], "someone-elses", [])).toEqual({
      allowed: false,
      reason: "not_found",
    });
  });

  it("has a message for every refusal", () => {
    for (const reason of ["not_found", "last_method", "role_needs_two"] as const) {
      expect(unlinkRefusal(reason)).not.toBe("");
    }
  });
});

describe("linkableProviders", () => {
  const providers = readOutsideProviders({
    AUTH_OUTSIDE_PROVIDERS: "google,github:signin,mock:link",
    AUTH_GOOGLE_CLIENT_ID: "g",
    AUTH_GOOGLE_CLIENT_SECRET: "g",
    AUTH_GITHUB_CLIENT_ID: "h",
    AUTH_GITHUB_CLIENT_SECRET: "h",
    AUTH_MOCK_PROVIDER_URL: "http://localhost:5190",
  });

  it("offers providers enabled for linking that are not linked yet (D23)", () => {
    expect(linkableProviders(providers, [password]).map((p) => p.id)).toEqual(["google", "mock"]);
    expect(linkableProviders(providers, [password, google]).map((p) => p.id)).toEqual(["mock"]);
  });
});

describe("linkRefusalMessage", () => {
  it("names the reason for known codes", () => {
    expect(linkRefusalMessage("account_already_linked_to_different_user")).toContain(
      "already belongs to another account",
    );
    expect(linkRefusalMessage("handle_not_found")).toContain("handle could not be found");
    expect(linkRefusalMessage("session_not_fresh")).toBe(STALE_SESSION_MESSAGE);
    expect(linkRefusalMessage("not_linkable")).toBe("That sign-in method cannot be linked.");
  });

  it("never echoes an unknown code", () => {
    const message = linkRefusalMessage("<script>alert(1)</script>");
    expect(message).not.toContain("script");
    expect(linkRefusalMessage(undefined)).toBe(message);
  });
});
