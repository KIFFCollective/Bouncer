import { describe, expect, it } from "vite-plus/test";
import { readAuthSettings } from "../server/auth-settings.ts";
import {
  ACCESS_TOKEN_SECONDS,
  oauthProviderOptions,
  REFRESH_TOKEN_SECONDS,
} from "../server/oauth-config.ts";

const settings = (env: Record<string, unknown> = {}) =>
  readAuthSettings({ AUTH_OAUTH_RESOURCES: "demo=http://localhost:5181", ...env });

describe("oauthProviderOptions", () => {
  it("keeps client registration closed unless the deployment opens it", () => {
    const options = oauthProviderOptions(settings());
    expect(options.allowDynamicClientRegistration).toBe(false);
    expect(options.allowUnauthenticatedClientRegistration).toBe(false);
    expect("clientRegistrationDefaultResources" in options).toBe(false);
  });

  it("opens registration for public native clients, linked to the configured audiences", () => {
    const options = oauthProviderOptions(settings({ AUTH_OAUTH_DCR: "public" }));
    expect(options.allowDynamicClientRegistration).toBe(true);
    expect(options.allowUnauthenticatedClientRegistration).toBe(true);
    expect(options.clientRegistrationDefaultApplicationType).toBe("infer");
    expect(options.clientRegistrationRequirePKCE).toBe(true);
    // Registration is rate limited: 5 requests a minute per caller.
    expect(options.rateLimit?.register).toEqual({ window: 60, max: 5 });
    // Per-client resource enforcement is on by default, so a registered client that
    // never names its audience must still be linked to every configured one.
    expect(options.clientRegistrationDefaultResources).toEqual(["http://localhost:5181"]);
  });

  it("pins the token lifetimes", () => {
    const options = oauthProviderOptions(settings());
    expect(options.accessTokenExpiresIn).toBe(ACCESS_TOKEN_SECONDS);
    expect(options.refreshTokenExpiresIn).toBe(REFRESH_TOKEN_SECONDS);
    // 15 minutes for access tokens (D5), 30 days for refresh tokens (Paparazzi P3, B5).
    expect(ACCESS_TOKEN_SECONDS).toBe(15 * 60);
    expect(REFRESH_TOKEN_SECONDS).toBe(30 * 24 * 60 * 60);
  });
});
