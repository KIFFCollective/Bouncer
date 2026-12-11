import { describe, expect, it } from "vite-plus/test";
import { AuthSettingsError } from "../server/auth-settings.ts";
import {
  canLink,
  canSignIn,
  decideOutsideSignUp,
  invitationCookie,
  MOCK_CLIENT,
  OUTSIDE_CALLBACK_PATHS,
  oauthResumeCookie,
  readInvitationCookie,
  readOauthResumeCookie,
  readOutsideProviders,
  withoutUpstreamTokens,
} from "../server/outside-providers.ts";

const google = { AUTH_GOOGLE_CLIENT_ID: "g-id", AUTH_GOOGLE_CLIENT_SECRET: "g-secret" };
const github = { AUTH_GITHUB_CLIENT_ID: "h-id", AUTH_GITHUB_CLIENT_SECRET: "h-secret" };

describe("readOutsideProviders", () => {
  it("enables nothing by default (D23)", () => {
    expect(readOutsideProviders({})).toEqual([]);
    expect(readOutsideProviders({ ...google, ...github })).toEqual([]);
    expect(readOutsideProviders({ AUTH_OUTSIDE_PROVIDERS: " , " })).toEqual([]);
  });

  it("reads providers with their modes, defaulting to both", () => {
    const providers = readOutsideProviders({
      AUTH_OUTSIDE_PROVIDERS: "google, GitHub:signin",
      ...google,
      ...github,
    });
    expect(providers.map(({ id, mode }) => ({ id, mode }))).toEqual([
      { id: "google", mode: "both" },
      { id: "github", mode: "signin" },
    ]);
    expect(providers[0]?.clientId).toBe("g-id");
    expect(providers[1]?.clientSecret).toBe("h-secret");
  });

  it("refuses unknown providers, bad modes and duplicates", () => {
    for (const list of ["facebook", "google:sometimes", "google:both:x", "google,google"]) {
      expect(() => readOutsideProviders({ AUTH_OUTSIDE_PROVIDERS: list, ...google })).toThrow(
        AuthSettingsError,
      );
    }
  });

  it("refuses a listed provider without credentials, and never echoes secrets", () => {
    const run = () =>
      readOutsideProviders({
        AUTH_OUTSIDE_PROVIDERS: "google",
        AUTH_GOOGLE_CLIENT_ID: "g-id",
        AUTH_GOOGLE_CLIENT_SECRET: "  ",
      });
    expect(run).toThrow(AuthSettingsError);
    expect(run).toThrow(/AUTH_GOOGLE_CLIENT_SECRET/);
    expect(run).not.toThrow(/g-id/);
  });

  it("allows the mock provider only on localhost", () => {
    const [mock] = readOutsideProviders({
      AUTH_OUTSIDE_PROVIDERS: "mock",
      AUTH_MOCK_PROVIDER_URL: "http://localhost:5190",
    });
    expect(mock).toMatchObject({ id: "mock", baseUrl: "http://localhost:5190", ...MOCK_CLIENT });
    for (const url of [
      undefined,
      "https://mock.example.com",
      "http://localhost:5190/path",
      "not a url",
    ]) {
      expect(() =>
        readOutsideProviders({ AUTH_OUTSIDE_PROVIDERS: "mock", AUTH_MOCK_PROVIDER_URL: url }),
      ).toThrow(AuthSettingsError);
    }
  });
});

describe("readOutsideProviders: atproto (M6 S3)", () => {
  it("needs no client secret and asks for a handle", () => {
    const [atproto] = readOutsideProviders({ AUTH_OUTSIDE_PROVIDERS: "atproto:signin" });
    expect(atproto).toMatchObject({
      id: "atproto",
      mode: "signin",
      label: "Bluesky",
      needsHandle: true,
      baseUrl: null,
    });
  });

  it("allows the mock Atmosphere network only on localhost", () => {
    const [atproto] = readOutsideProviders({
      AUTH_OUTSIDE_PROVIDERS: "atproto",
      AUTH_ATPROTO_MOCK_URL: "http://localhost:5191",
    });
    expect(atproto?.baseUrl).toBe("http://localhost:5191");
    for (const url of ["https://bsky.social", "http://localhost:5191/x", "nope"]) {
      expect(() =>
        readOutsideProviders({ AUTH_OUTSIDE_PROVIDERS: "atproto", AUTH_ATPROTO_MOCK_URL: url }),
      ).toThrow(AuthSettingsError);
    }
  });
});

describe("readOutsideProviders: mastodon (M6 S5, D28)", () => {
  it("needs the instance allowlist and has no client secret of its own", () => {
    const [mastodon] = readOutsideProviders({
      AUTH_OUTSIDE_PROVIDERS: "mastodon",
      AUTH_MASTODON_INSTANCES: "Mastodon.Social, mastodon.social ",
    });
    expect(mastodon).toMatchObject({
      id: "mastodon",
      mode: "both",
      label: "Mastodon",
      needsHandle: false,
      instances: ["mastodon.social"],
      baseUrl: null,
    });
  });

  it("is refused with an empty or missing allowlist (fail closed)", () => {
    for (const instances of [undefined, "", " , "]) {
      expect(() =>
        readOutsideProviders({
          AUTH_OUTSIDE_PROVIDERS: "mastodon",
          AUTH_MASTODON_INSTANCES: instances,
        }),
      ).toThrow(AuthSettingsError);
    }
  });

  it("refuses entries that are not plain host names", () => {
    for (const instances of [
      "https://mastodon.social",
      "mastodon.social/path",
      "a b.social",
      "localhost",
      "m.social:443",
    ]) {
      expect(() =>
        readOutsideProviders({
          AUTH_OUTSIDE_PROVIDERS: "mastodon",
          AUTH_MASTODON_INSTANCES: instances,
        }),
      ).toThrow(AuthSettingsError);
    }
  });

  it("keeps the mock domain and real servers apart", () => {
    const env = {
      AUTH_OUTSIDE_PROVIDERS: "mastodon",
      AUTH_MASTODON_MOCK_URL: "http://localhost:5192",
    };
    expect(
      readOutsideProviders({ ...env, AUTH_MASTODON_INSTANCES: "a.mastodon.test" })[0],
    ).toMatchObject({ instances: ["a.mastodon.test"], baseUrl: "http://localhost:5192" });
    expect(() =>
      readOutsideProviders({ ...env, AUTH_MASTODON_INSTANCES: "mastodon.social" }),
    ).toThrow(AuthSettingsError);
    expect(() =>
      readOutsideProviders({
        AUTH_OUTSIDE_PROVIDERS: "mastodon",
        AUTH_MASTODON_INSTANCES: "a.mastodon.test",
      }),
    ).toThrow(AuthSettingsError);
    expect(() =>
      readOutsideProviders({
        ...env,
        AUTH_MASTODON_MOCK_URL: "https://mastodon.social",
        AUTH_MASTODON_INSTANCES: "a.mastodon.test",
      }),
    ).toThrow(AuthSettingsError);
  });

  it("sends the callback through the invite-only hook", () => {
    expect(OUTSIDE_CALLBACK_PATHS.has("/mastodon/callback")).toBe(true);
  });
});

describe("provider modes", () => {
  const base = {
    id: "google",
    label: "Google",
    clientId: "",
    clientSecret: "",
    baseUrl: null,
    needsHandle: false,
    instances: [],
  };
  it("separates sign-in from linking (D23)", () => {
    expect(canSignIn({ ...base, id: "google", mode: "signin" })).toBe(true);
    expect(canLink({ ...base, id: "google", mode: "signin" })).toBe(false);
    expect(canSignIn({ ...base, id: "google", mode: "link" })).toBe(false);
    expect(canLink({ ...base, id: "google", mode: "link" })).toBe(true);
    expect(canSignIn({ ...base, id: "google", mode: "both" })).toBe(true);
    expect(canLink({ ...base, id: "google", mode: "both" })).toBe(true);
  });
});

describe("decideOutsideSignUp (D21)", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const pending = {
    email: " Invitee@Example.com ",
    status: "pending",
    expiresAt: "2026-12-08T12:00:00Z",
  };
  const context = { bootstrapEmail: "owner@example.com", emailTaken: false };

  it("refuses an unknown identity with no invitation, in every case", () => {
    expect(decideOutsideSignUp(null, context, now)).toEqual({ allowed: false });
  });

  it("gives the new user the invitation's address, never the provider's", () => {
    expect(decideOutsideSignUp(pending, context, now)).toEqual({
      allowed: true,
      email: "invitee@example.com",
    });
  });

  it("refuses used, expired and bootstrap invitations", () => {
    expect(decideOutsideSignUp({ ...pending, status: "accepted" }, context, now).allowed).toBe(
      false,
    );
    expect(
      decideOutsideSignUp({ ...pending, expiresAt: "2026-12-01T11:59:59Z" }, context, now).allowed,
    ).toBe(false);
    expect(
      decideOutsideSignUp({ ...pending, email: "OWNER@example.com" }, context, now).allowed,
    ).toBe(false);
  });

  it("refuses an address that already has an account (that person signs in, D27)", () => {
    expect(decideOutsideSignUp(pending, { ...context, emailTaken: true }, now).allowed).toBe(false);
  });
});

describe("invitation cookie", () => {
  it("is HttpOnly, scoped to Better Auth's paths, short-lived, and Secure on https", () => {
    const cookie = invitationCookie("inv 1", true);
    expect(cookie).toMatch(/^bouncer_outside_invitation=inv%201; /);
    expect(cookie).toContain("Path=/api/auth/");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("Max-Age=600");
    expect(invitationCookie("inv", false)).not.toContain("Secure");
  });

  it("clears when there is no invitation", () => {
    expect(invitationCookie(null, true)).toMatch(/^bouncer_outside_invitation=; .*Max-Age=0$/);
  });

  it("reads the id back from a Cookie header, and nothing else", () => {
    expect(readInvitationCookie("a=1; bouncer_outside_invitation=inv%201; b=2")).toBe("inv 1");
    expect(readInvitationCookie("xbouncer_outside_invitation=inv")).toBeNull();
    expect(readInvitationCookie("bouncer_outside_invitation=")).toBeNull();
    expect(readInvitationCookie("bouncer_outside_invitation=%E0%A4%A")).toBeNull();
    expect(readInvitationCookie(`bouncer_outside_invitation=${"x".repeat(201)}`)).toBeNull();
    expect(readInvitationCookie(null)).toBeNull();
  });
});

describe("oauth resume cookie (Paparazzi P3, B4)", () => {
  it("is HttpOnly, scoped to the login page, short-lived, and Secure on https", () => {
    const cookie = oauthResumeCookie("client_id=abc&sig=def", true);
    expect(cookie).toMatch(/^bouncer_oauth_resume=client_id%3Dabc%26sig%3Ddef; /);
    expect(cookie).toContain("Path=/login");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("Max-Age=600");
    expect(oauthResumeCookie("q", false)).not.toContain("Secure");
  });

  it("clears when there is nothing to resume", () => {
    expect(oauthResumeCookie(null, true)).toMatch(/^bouncer_oauth_resume=; .*Max-Age=0$/);
  });

  it("reads the query back from a Cookie header, and nothing else", () => {
    expect(readOauthResumeCookie("a=1; bouncer_oauth_resume=client_id%3Dabc; b=2")).toBe(
      "client_id=abc",
    );
    expect(readOauthResumeCookie("xbouncer_oauth_resume=q")).toBeNull();
    expect(readOauthResumeCookie("bouncer_oauth_resume=")).toBeNull();
    expect(readOauthResumeCookie("bouncer_oauth_resume=%E0%A4%A")).toBeNull();
    expect(readOauthResumeCookie(`bouncer_oauth_resume=${"x".repeat(8193)}`)).toBeNull();
    expect(readOauthResumeCookie(null)).toBeNull();
  });
});

describe("withoutUpstreamTokens (D24)", () => {
  it("clears tokens present in a write and leaves everything else", () => {
    expect(
      withoutUpstreamTokens({
        providerId: "google",
        accountId: "123",
        accessToken: "a",
        refreshToken: "r",
        idToken: "i",
        scope: "openid",
      }),
    ).toEqual({
      providerId: "google",
      accountId: "123",
      accessToken: null,
      refreshToken: null,
      idToken: null,
      scope: "openid",
    });
  });

  it("does not add token fields to a write that has none", () => {
    expect(withoutUpstreamTokens({ password: "hash" })).toEqual({ password: "hash" });
  });
});
