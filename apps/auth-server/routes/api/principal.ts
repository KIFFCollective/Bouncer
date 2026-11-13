import { ErrorCode } from "@kiffcollective/bouncer-core";
import { defineHandler } from "void";
import { getSession } from "void/auth";
import { listMemberships, sessionPrincipal } from "../../server/services/principal.ts";
import { getAuth } from "../../server/void-auth.ts";

// The kit forwards the session cookie here and gets back the Principal (SPEC 9). The
// path is PRINCIPAL_PATH in `core`. Void has already validated the cookie against the
// database (cookie cache is off), so a signed-out session gets 401 at once.
export const GET = defineHandler(async (c) => {
  c.header("cache-control", "no-store");
  const state = getSession();
  if (state === null) return c.json({ error: ErrorCode.Unauthenticated }, 401);
  const memberships = await listMemberships(getAuth(c), state.user.id);
  return c.json({ principal: sessionPrincipal(state.session, state.user, memberships) });
});
