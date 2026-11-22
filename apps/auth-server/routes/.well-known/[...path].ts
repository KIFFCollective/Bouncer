import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { defineHandler } from "void";
import { getAuth } from "../../server/void-auth.ts";

// OAuth discovery (RFC 8414) and OpenID discovery. Void only forwards `/api/auth/*` to
// Better Auth, so these root paths are served here (TECH_STACK 8.2). The issuer is this
// server's origin (auth-options.ts), so both documents sit at the root.
export const GET = defineHandler(async (c) => {
  const path = new URL(c.req.url).pathname;
  const auth = getAuth(c);
  if (path === "/.well-known/oauth-authorization-server") {
    return oauthProviderAuthServerMetadata(auth)(c.req.raw);
  }
  if (path === "/.well-known/openid-configuration") {
    return oauthProviderOpenIdConfigMetadata(auth)(c.req.raw);
  }
  return c.json({ error: "not_found" }, 404);
});
