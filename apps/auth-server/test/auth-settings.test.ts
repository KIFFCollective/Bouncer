import { describe, expect, it } from "vite-plus/test";
import {
  AuthSettingsError,
  canCreateOrganization,
  decideSignUp,
  isPendingInvitation,
  readAuthSettings,
  setupTokenMatches,
  trustedOriginsFor,
  type AuthSettings,
} from "../server/auth-settings.ts";

const invite: AuthSettings = {
  cookieDomain: "example.com",
  bootstrapEmail: "owner@example.com",
  signUpMode: "invite",
  oauthDcr: "off",
  setupToken: "s".repeat(32),
  oauthResources: [],
};

describe("readAuthSettings", () => {
  it("defaults to invite mode with no cookie domain", () => {
    expect(readAuthSettings({})).toEqual({
      cookieDomain: null,
      bootstrapEmail: null,
      signUpMode: "invite",
      oauthDcr: "off",
      setupToken: null,
      oauthResources: [],
    });
  });

  it("reads OAuth resources as origins, with optional app ids", () => {
    expect(
      readAuthSettings({
        AUTH_OAUTH_RESOURCES:
          " https://demo.example.com, http://localhost:5181 ,,https://demo.example.com",
      }).oauthResources,
    ).toEqual([
      { app: null, origin: "https://demo.example.com" },
      { app: null, origin: "http://localhost:5181" },
    ]);
    expect(
      readAuthSettings({
        AUTH_OAUTH_RESOURCES: "demo=https://demo.example.com,paparazzi=http://localhost:5181",
      }).oauthResources,
    ).toEqual([
      { app: "demo", origin: "https://demo.example.com" },
      { app: "paparazzi", origin: "http://localhost:5181" },
    ]);
  });

  it("rejects OAuth resources that are not bare origins, and bad app ids", () => {
    for (const value of [
      "demo.example.com",
      "https://demo.example.com/",
      "https://demo.example.com/api",
      "http://demo.example.com",
      "Demo App=https://demo.example.com",
      "demo=https://demo.example.com/api",
    ]) {
      expect(() => readAuthSettings({ AUTH_OAUTH_RESOURCES: value })).toThrow(AuthSettingsError);
    }
  });

  it("normalizes values", () => {
    expect(
      readAuthSettings({
        AUTH_COOKIE_DOMAIN: " Example.COM ",
        AUTH_BOOTSTRAP_EMAIL: "Owner@Example.com",
        AUTH_SIGNUP_MODE: "open",
      }),
    ).toEqual({
      cookieDomain: "example.com",
      bootstrapEmail: "owner@example.com",
      signUpMode: "open",
      oauthDcr: "off",
      setupToken: null,
      oauthResources: [],
    });
  });

  it("reads open client registration, and refuses anything else", () => {
    expect(readAuthSettings({ AUTH_OAUTH_DCR: " public " }).oauthDcr).toBe("public");
    expect(readAuthSettings({ AUTH_OAUTH_DCR: "off" }).oauthDcr).toBe("off");
    expect(readAuthSettings({ AUTH_OAUTH_DCR: "" }).oauthDcr).toBe("off");
    expect(() => readAuthSettings({ AUTH_OAUTH_DCR: "yes" })).toThrow(AuthSettingsError);
  });

  it("rejects a short setup token without echoing it", () => {
    expect(() => readAuthSettings({ AUTH_SETUP_TOKEN: "short-secret" })).toThrow(
      /at least 32 characters$/,
    );
    expect(readAuthSettings({ AUTH_SETUP_TOKEN: ` ${"t".repeat(32)} ` }).setupToken).toBe(
      "t".repeat(32),
    );
  });

  it("rejects a cookie domain that is not a bare domain", () => {
    for (const value of [
      ".example.com",
      "https://example.com",
      "example.com/",
      "localhost",
      "a b.com",
    ]) {
      expect(() => readAuthSettings({ AUTH_COOKIE_DOMAIN: value })).toThrow(AuthSettingsError);
    }
  });

  it("rejects an unknown sign-up mode", () => {
    expect(() => readAuthSettings({ AUTH_SIGNUP_MODE: "closed" })).toThrow(AuthSettingsError);
  });

  it("rejects the same origin twice in different forms (fail closed)", () => {
    // A plain entry before an appid= one silently kept the plain entry, dropping the
    // allowlist the appid= entry was there to give.
    for (const value of [
      "https://demo.example.com,demo=https://demo.example.com",
      "demo=https://demo.example.com,https://demo.example.com",
      "demo=https://demo.example.com,paparazzi=https://demo.example.com",
    ]) {
      expect(() => readAuthSettings({ AUTH_OAUTH_RESOURCES: value })).toThrow(AuthSettingsError);
      expect(() => readAuthSettings({ AUTH_OAUTH_RESOURCES: value })).toThrow(
        /names https:\/\/demo\.example\.com twice/,
      );
    }
    // The same entry twice names one audience, so it stays allowed.
    expect(
      readAuthSettings({
        AUTH_OAUTH_RESOURCES: "demo=https://demo.example.com,demo=https://demo.example.com",
      }).oauthResources,
    ).toEqual([{ app: "demo", origin: "https://demo.example.com" }]);
  });
});

describe("decideSignUp", () => {
  const now = new Date("2026-11-08T12:00:00Z");
  const invitation = {
    email: "Invitee@example.com",
    status: "pending",
    expiresAt: "2026-11-09T00:00:00Z",
  };
  const none = { invitation: null, setupTokenValid: false };
  const withToken = { invitation: null, setupTokenValid: true };
  const withInvitation = { invitation, setupTokenValid: false };
  const refused = { allowed: false };
  const verified = { allowed: true, emailVerified: true };
  const open = { ...invite, signUpMode: "open" as const };

  it("lets the bootstrap administrator in as verified with the setup token, ignoring case", () => {
    expect(decideSignUp(" OWNER@example.com", invite, withToken, now)).toEqual(verified);
  });

  it("refuses the bootstrap address without the setup token, in every mode", () => {
    expect(decideSignUp("owner@example.com", invite, none, now)).toEqual(refused);
    expect(decideSignUp("owner@example.com", open, none, now)).toEqual(refused);
    const ownerInvitation = { ...invitation, email: "owner@example.com" };
    expect(
      decideSignUp(
        "owner@example.com",
        open,
        { ...withInvitation, invitation: ownerInvitation },
        now,
      ),
    ).toEqual(refused);
  });

  it("gives the setup token no power over other addresses", () => {
    expect(decideSignUp("someone@example.com", invite, withToken, now)).toEqual(refused);
  });

  it("accepts a valid invitation for the same address as verified", () => {
    expect(decideSignUp("invitee@EXAMPLE.com", invite, withInvitation, now)).toEqual(verified);
  });

  it("refuses an invited address without the invitation link", () => {
    expect(decideSignUp("invitee@example.com", invite, none, now)).toEqual(refused);
  });

  it("refuses an invitation used for a different address", () => {
    expect(decideSignUp("someone@example.com", invite, withInvitation, now)).toEqual(refused);
  });

  it("refuses expired or already used invitations", () => {
    const expired = {
      invitation: { ...invitation, expiresAt: "2026-11-08T11:59:59Z" },
      setupTokenValid: false,
    };
    const accepted = { invitation: { ...invitation, status: "accepted" }, setupTokenValid: false };
    expect(decideSignUp("invitee@example.com", invite, expired, now)).toEqual(refused);
    expect(decideSignUp("invitee@example.com", invite, accepted, now)).toEqual(refused);
  });

  it("lets anyone else in unverified when sign-up is open", () => {
    expect(decideSignUp("someone@example.com", open, none, now)).toEqual({
      allowed: true,
      emailVerified: false,
    });
    expect(decideSignUp("invitee@example.com", open, withInvitation, now)).toEqual(verified);
  });
});

describe("setupTokenMatches", () => {
  const token = "x".repeat(40);

  it("matches only the exact token", async () => {
    expect(await setupTokenMatches(token, token)).toBe(true);
    expect(await setupTokenMatches(`${token}y`, token)).toBe(false);
    expect(await setupTokenMatches(token.slice(1), token)).toBe(false);
  });

  it("never matches when either side is missing", async () => {
    expect(await setupTokenMatches(null, token)).toBe(false);
    expect(await setupTokenMatches(token, null)).toBe(false);
    expect(await setupTokenMatches(null, null)).toBe(false);
  });
});

describe("canCreateOrganization", () => {
  it("allows only the bootstrap administrator", () => {
    expect(canCreateOrganization("Owner@example.com", invite)).toBe(true);
    expect(canCreateOrganization("someone@example.com", invite)).toBe(false);
    expect(canCreateOrganization("owner@example.com", { ...invite, bootstrapEmail: null })).toBe(
      false,
    );
  });
});

describe("trustedOriginsFor", () => {
  it("trusts only the request origin without a cookie domain", () => {
    expect(trustedOriginsFor({ ...invite, cookieDomain: null }, "http://localhost:5180")).toEqual([
      "http://localhost:5180",
    ]);
  });

  it("trusts the cookie domain and its subdomains over https", () => {
    expect(trustedOriginsFor(invite, "https://auth.example.com")).toEqual([
      "https://auth.example.com",
      "https://example.com",
      "https://*.example.com",
    ]);
  });
});

describe("isPendingInvitation", () => {
  const now = new Date("2026-11-07T12:00:00Z");

  it("accepts a pending invitation that has not expired", () => {
    expect(isPendingInvitation({ status: "pending", expiresAt: "2026-11-08T00:00:00Z" }, now)).toBe(
      true,
    );
  });

  it("rejects expired or used invitations", () => {
    expect(isPendingInvitation({ status: "pending", expiresAt: "2026-11-07T11:59:59Z" }, now)).toBe(
      false,
    );
    expect(
      isPendingInvitation({ status: "accepted", expiresAt: "2026-11-08T00:00:00Z" }, now),
    ).toBe(false);
  });
});
