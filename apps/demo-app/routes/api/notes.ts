import { defineHandler } from "void";
import { getKit, requirePermission } from "../../server/kit.ts";

// A cookie-authenticated write: the kit's Origin check (SPEC 9, rule 5) runs before the
// permission check, so a cross-origin post gets 403 `origin_not_allowed`.
export const POST = defineHandler(requirePermission("demo", "write"), async (c) => {
  const principal = await getKit().verify(c.req.raw);
  return { saved: true, by: principal?.id ?? null };
});
