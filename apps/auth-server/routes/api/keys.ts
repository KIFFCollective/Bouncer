import { defineHandler } from "void";
import { getUser } from "void/auth";
import { z } from "zod";
import { MAX_KEY_DAYS } from "../../server/api-key-config.ts";
import { isSameOrigin } from "../../server/same-origin.ts";
import { AccountError } from "../../server/services/accounts.ts";
import { createKey } from "../../server/services/api-keys.ts";
import { getAuth } from "../../server/void-auth.ts";

const body = z.object({
  owner: z.enum(["user", "org"]),
  organizationId: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(64),
  permissions: z.array(z.string().max(100)).min(1).max(50),
  expiresInDays: z.number().int().min(1).max(MAX_KEY_DAYS).nullable(),
});

// Creates an API key for the keys page. A route, not a page action, because the full key
// must reach the browser exactly once and Void page actions cannot return data.
export const POST = defineHandler(async (c) => {
  c.header("cache-control", "no-store");
  if (!isSameOrigin(c.req.raw)) return c.json({ error: "origin_not_allowed" }, 403);
  const user = getUser();
  if (user === null) return c.json({ error: "unauthenticated" }, 401);

  const parsed = body.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ errors: { form: "Check the name, organization and permissions." } }, 400);
  }
  try {
    const created = await createKey(getAuth(c), user, parsed.data);
    return c.json(created, 201);
  } catch (error) {
    if (error instanceof AccountError) {
      return c.json({ errors: { [error.field]: error.message } }, 400);
    }
    throw error;
  }
});
