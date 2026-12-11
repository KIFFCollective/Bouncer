import { defineHandler } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import {
  canCreateOrganization,
  oauthAudiences,
  readAuthSettings,
} from "../../server/auth-settings.ts";
import { isSameOrigin } from "../../server/same-origin.ts";
import { AccountError } from "../../server/services/accounts.ts";
import { createClient } from "../../server/services/oauth.ts";
import { getAuth } from "../../server/void-auth.ts";

const body = z.object({
  kind: z.enum(["web", "machine"]),
  name: z.string().trim().min(1).max(100),
  redirectUris: z.array(z.url().max(2000)).max(10),
  resources: z.array(z.string().max(2000)).max(20),
  scopes: z.array(z.string().max(100)).max(50),
  firstParty: z.boolean(),
});

// Creates an OAuth client for the clients page. A route, because the client secret must
// reach the browser exactly once (as with API keys). Bootstrap administrator only.
export const POST = defineHandler(async (c) => {
  c.header("cache-control", "no-store");
  if (!isSameOrigin(c.req.raw)) return c.json({ error: "origin_not_allowed" }, 403);
  const user = getUser();
  const settings = readAuthSettings(c.env as Record<string, unknown>);
  if (user === null) return c.json({ error: "unauthenticated" }, 401);
  if (!canCreateOrganization(user.email, settings)) return c.json({ error: "forbidden" }, 403);

  const parsed = body.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ errors: { form: "Check the client details." } }, 400);
  try {
    const created = await createClient(
      getAuth(c),
      c.req.raw.headers,
      oauthAudiences(settings),
      parsed.data,
    );
    return c.json(created, 201);
  } catch (error) {
    if (error instanceof AccountError) {
      return c.json({ errors: { [error.field]: error.message } }, 400);
    }
    throw error;
  }
});
