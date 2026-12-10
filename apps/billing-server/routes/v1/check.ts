import { defineHandler } from "void";
import { asUsageWriter, json, readBody, respond } from "../../server/api.ts";
import { usageContext } from "../../server/runtime.ts";
import { checkBody } from "../../server/schemas.ts";
import { check } from "../../server/services/usage.ts";

export const POST = defineHandler(async (c) => {
  const caller = await asUsageWriter(c.req.raw);
  if (caller instanceof Response) return caller;
  return respond(async () => {
    const body = await readBody(c.req.raw, checkBody);
    return json(200, await check(usageContext(), caller, body));
  });
});
