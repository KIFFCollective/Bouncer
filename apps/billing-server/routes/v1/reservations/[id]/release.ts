import { defineHandler } from "void";
import { asUsageWriter, json, respond } from "../../../../server/api.ts";
import { usageContext } from "../../../../server/runtime.ts";
import { release } from "../../../../server/services/usage.ts";

export const POST = defineHandler(async (c) => {
  const caller = await asUsageWriter(c.req.raw);
  if (caller instanceof Response) return caller;
  return respond(async () => {
    const id = c.req.param("id") ?? "";
    return json(200, await release(usageContext(), caller.id, id));
  });
});
