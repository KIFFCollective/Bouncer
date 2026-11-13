import { defineHandler, type InferProps } from "void";
import { ValidationError } from "void/handler";
import { env } from "void/env";
import { z } from "zod";
import { getKit } from "../server/kit.ts";

export type Props = InferProps<typeof loader>;

// Shows what the kit sees for this request. Signing in happens on the auth server; the
// shared session cookie then reaches this app (SPEC D1).
export const loader = defineHandler(async (c) => {
  const kit = getKit();
  const { principal, error } = await kit.authenticate(c.req.raw);
  return {
    principal,
    error,
    canWrite: kit.can(principal, "demo", "write"),
    loginUrl: new URL("/login", env.BOUNCER_AUTH_URL).href,
  };
});

export const actions = {
  // A cookie-authenticated page action. Void rejects cross-origin page actions itself
  // (Void 1.4.0 docs, "Authentication and origin checks"); the kit checks again.
  save: defineHandler.withValidator({
    body: z.object({ note: z.string().trim().min(1).max(200) }),
  })(async (c, { body }) => {
    const kit = getKit();
    const principal = await kit.verify(c.req.raw);
    if (!kit.can(principal, "demo", "write")) {
      throw new ValidationError({ note: "You need the demo:write permission to save notes." });
    }
    return { saved: body.note };
  }),
};
