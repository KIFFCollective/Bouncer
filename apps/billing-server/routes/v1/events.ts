import { defineHandler } from "void";
import { asUsageWriter, json, readBody, respond } from "../../server/api.ts";
import { usageContext } from "../../server/runtime.ts";
import { eventsBody } from "../../server/schemas.ts";
import { record } from "../../server/services/usage.ts";

export const POST = defineHandler(async (c) => {
  const caller = await asUsageWriter(c.req.raw);
  if (caller instanceof Response) return caller;
  return respond(async () => {
    const events = await readBody(c.req.raw, eventsBody);
    return json(200, await record(usageContext(), caller.id, events));
  });
});
