import { defineHandler } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { redirectWithAuthHeaders, withFormErrors } from "../server/page-helpers.ts";
import { signIn } from "../server/services/accounts.ts";
import { getAuth } from "../server/void-auth.ts";

export const loader = defineHandler((c) => {
  if (getUser() !== null) return c.redirect("/account");
  return {};
});

export const action = defineHandler.withValidator({
  body: z.object({ email: z.email(), password: z.string().min(1).max(128) }),
})(async (c, { body }) => {
  const headers = await withFormErrors(() => signIn(getAuth(c), c.req.raw.headers, body));
  return redirectWithAuthHeaders("/account", headers);
});
