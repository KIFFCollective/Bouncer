import { defineHandler } from "void";
import { asUsageWriter, json, readBody, respond } from "../../../server/api.ts";
import { usageContext } from "../../../server/runtime.ts";
import { reserveBody } from "../../../server/schemas.ts";
import { reserve } from "../../../server/services/usage.ts";

export const POST = defineHandler(async (c) => {
  const caller = await asUsageWriter(c.req.raw);
  if (caller instanceof Response) return caller;
  return respond(async () => {
    const body = await readBody(c.req.raw, reserveBody);
    const result = await reserve(usageContext(), caller.id, body);
    if (!result.reserved) return json(402, { error: result.error, ...result.decision });
    const { reservationId, expiresAt, decision } = result;
    return json(201, { reservationId, expiresAt, ...decision });
  });
});
