import { ErrorCode } from "@kiffcollective/bouncer-core";
import { defineHandler } from "void";
import { isUsageClient, mayReadAllowances } from "../../../../server/access.ts";
import { authenticate, json, writerFor } from "../../../../server/api.ts";
import { usageContext } from "../../../../server/runtime.ts";
import { orgId } from "../../../../server/schemas.ts";
import { getAllowances } from "../../../../server/services/balances.ts";

export const GET = defineHandler(async (c) => {
  const caller = await authenticate(c.req.raw);
  if (caller instanceof Response) return caller;
  const org = orgId.safeParse(c.req.param("orgId"));
  if (!org.success) return json(400, { error: "invalid_request" });
  // A client sees only its own app's meters; a person sees their whole organization.
  let app: string | null = null;
  if (isUsageClient(caller)) {
    const writer = await writerFor(caller);
    if (writer instanceof Response) return writer;
    app = writer.app;
  } else if (!mayReadAllowances(caller, org.data)) {
    return json(403, { error: ErrorCode.Forbidden });
  }
  const { db, catalog, now } = usageContext();
  return json(200, await getAllowances(db, catalog, org.data, now, app));
});
