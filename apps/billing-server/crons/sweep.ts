// Every minute: give back expired reservations, send waiting usage and apply waiting
// webhooks. Each step is safe to repeat.
import { defineScheduled } from "void";
import { provider, usageContext } from "../server/runtime.ts";
import { deliverOutbox, processInbox } from "../server/services/provider-sync.ts";
import { sweepExpired } from "../server/services/usage.ts";

export const cron = "* * * * *";

export default defineScheduled(async () => {
  const context = usageContext();
  await sweepExpired(context);
  await deliverOutbox(context.db, provider, context.now);
  await processInbox(context.db, provider, context.now);
});
