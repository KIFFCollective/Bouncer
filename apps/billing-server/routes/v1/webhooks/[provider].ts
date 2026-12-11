import { defineHandler } from "void";
import { json } from "../../../server/api.ts";
import { database, provider } from "../../../server/runtime.ts";
import { receiveWebhook } from "../../../server/services/provider-sync.ts";

// No session or token: the provider's signature is the proof. The manual provider sends no
// webhooks, so this answers 404 until a real adapter exists.
export const POST = defineHandler(async (c) => {
  if (provider.id === "manual" || c.req.param("provider") !== provider.id) {
    return json(404, { error: "not_found" });
  }
  const accepted = await receiveWebhook(database(), provider, c.req.raw, Date.now());
  return accepted ? json(200, { ok: true }) : json(400, { error: "invalid_signature" });
});
