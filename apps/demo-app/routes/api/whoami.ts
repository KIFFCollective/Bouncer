import { defineHandler } from "void";
import { getKit, requirePermission } from "../../server/kit.ts";

// Any signed-in principal with `demo:read`. The middleware answers 401/403/503 otherwise.
export const GET = defineHandler(requirePermission("demo", "read"), async (c) => {
  const principal = await getKit().verify(c.req.raw);
  return { principal };
});
