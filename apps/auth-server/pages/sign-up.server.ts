import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { redirectWithAuthHeaders, withFormErrors } from "../server/page-helpers.ts";
import { signUp } from "../server/services/accounts.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

// Invitation links look like /sign-up?invitation=<id>. The id is checked at sign-up, not
// here, so this page never reveals whether an id is valid.
export const loader = defineHandler((c) => {
  if (getUser() !== null) return c.redirect("/account");
  return { invitationId: (c.req.query("invitation") ?? "").slice(0, 200) };
});

export const action = defineHandler.withValidator({
  body: z.object({
    name: z.string().trim().min(1).max(100),
    email: z.email(),
    // Better Auth's own minimum is 8; the maximum stops very long hashing work.
    password: z.string().min(8).max(128),
    invitationId: z.string().trim().max(200).default(""),
  }),
})(async (c, { body }) => {
  const input = { ...body, invitationId: body.invitationId === "" ? null : body.invitationId };
  const headers = await withFormErrors(() => signUp(getAuth(c), c.req.raw.headers, input));
  return redirectWithAuthHeaders("/account", headers);
});
