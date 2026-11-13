import { API_KEY_PREFIX, ErrorCode } from "@kiffcollective/bouncer-core";
import { defineHandler } from "void";
import { getSession } from "void/auth";
import { verifyKey } from "../../server/services/api-keys.ts";
import { listMemberships, sessionPrincipal } from "../../server/services/principal.ts";
import { getAuth } from "../../server/void-auth.ts";

// The kit forwards a credential here and gets back the Principal (SPEC 9). The path is
// PRINCIPAL_PATH in `core`.
// - `Authorization: Bearer bnc_…` is an API key (D16), checked live, so a revoked key
//   fails at once. It wins over any cookie on the same request.
// - Otherwise the session cookie, which Void has already checked against the database
//   (cookie cache is off), so a signed-out session gets 401 at once.
export const GET = defineHandler(async (c) => {
  c.header("cache-control", "no-store");
  const authorization = c.req.header("authorization");
  if (authorization !== undefined) {
    const match = /^bearer\s+(\S+)$/i.exec(authorization.trim());
    const key = match?.[1];
    if (key === undefined || !key.startsWith(API_KEY_PREFIX)) {
      // Access tokens are checked by the kit itself, never sent here.
      return c.json({ error: ErrorCode.InvalidCredential }, 401);
    }
    const result = await verifyKey(getAuth(c), key);
    if (result.principal === null) {
      const error = result.status === 429 ? ErrorCode.RateLimited : ErrorCode.InvalidCredential;
      return c.json({ error }, result.status);
    }
    return c.json({ principal: result.principal });
  }

  const state = getSession();
  if (state === null) return c.json({ error: ErrorCode.Unauthenticated }, 401);
  const memberships = await listMemberships(getAuth(c), state.user.id);
  return c.json({ principal: sessionPrincipal(state.session, state.user, memberships) });
});
