import { defineHandler } from "void";
import { asUsageWriter, json, readBody, respond } from "../../../../server/api.ts";
import { usageContext } from "../../../../server/runtime.ts";
import { commitBody } from "../../../../server/schemas.ts";
import { commit } from "../../../../server/services/usage.ts";

export const POST = defineHandler(async (c) => {
  const caller = await asUsageWriter(c.req.raw);
  if (caller instanceof Response) return caller;
  return respond(async () => {
    const body = await readBody(c.req.raw, commitBody);
    const id = c.req.param("id") ?? "";
    return json(200, await commit(usageContext(), caller.id, id, body.amount));
  });
});
