import { defineHandler, type InferProps } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { readForm } from "../server/page-helpers.ts";
import { answerConsent, describeConsent, signedOAuthQuery } from "../server/services/oauth.ts";
import { getAuth } from "../server/void-auth.ts";

export type Props = Exclude<InferProps<typeof loader>, Response>;

// The OAuth provider sends people here with a signed query when a client asks for scopes
// they have not yet granted. The answer posts natively, so the browser follows the
// redirect back to the client.
export const loader = defineHandler(async (c) => {
  const oauthQuery = signedOAuthQuery(c.req.url);
  if (oauthQuery === null) return c.redirect("/account");
  if (getUser() === null) return c.redirect(`/login?${oauthQuery}`);
  const request = await describeConsent(getAuth(c), c.req.raw.headers, oauthQuery);
  return { ...request, oauthQuery };
});

export const actions = {
  answer: defineHandler(async (c) => {
    const body = await readForm(
      c,
      z.object({ oauthQuery: z.string().min(1).max(8192), decision: z.enum(["accept", "deny"]) }),
    );
    if (body === null) return c.redirect("/account", 303);
    const next = await answerConsent(
      getAuth(c),
      c.req.raw,
      body.oauthQuery,
      body.decision === "accept",
    );
    return c.redirect(next, 303);
  }),
};
