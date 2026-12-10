import { defineHandler } from "void";
import { asUsageWriter, json, readBody, respond } from "../../../../server/api.ts";
import { usageContext } from "../../../../server/runtime.ts";
import { gaugeBody, meter, orgId } from "../../../../server/schemas.ts";
import { setGauge, UsageError } from "../../../../server/services/usage.ts";

export const PUT = defineHandler(async (c) => {
  const caller = await asUsageWriter(c.req.raw);
  if (caller instanceof Response) return caller;
  return respond(async () => {
    const org = orgId.safeParse(c.req.param("orgId"));
    const name = meter.safeParse(c.req.param("meter"));
    if (!org.success || !name.success) throw new UsageError(400, "invalid_request");
    const body = await readBody(c.req.raw, gaugeBody);
    const context = usageContext();
    const result = await setGauge(context, caller.id, {
      orgId: org.data,
      meter: name.data,
      value: body.value,
      asOf: body.asOf ?? context.now,
      idempotencyKey: body.idempotencyKey,
    });
    return json(200, result);
  });
});
