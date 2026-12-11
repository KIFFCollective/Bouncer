// The first adapter: the operator assigns plans on the operator page and no money moves.

import type { BillingProvider } from "./types.ts";

const noMoney = () => Promise.reject(new Error("The manual provider takes no money."));

export const manualProvider: BillingProvider = {
  id: "manual",
  ensureCustomer: ({ orgId }) => Promise.resolve({ customerId: orgId }),
  checkoutUrl: noMoney,
  portalUrl: noMoney,
  // Nobody to tell: accept everything so the outbox drains.
  exportUsage: (batch) =>
    Promise.resolve({ accepted: batch.map((record) => record.id), rejected: [] }),
  parseWebhook: noMoney,
  fetchSubscription: () => Promise.resolve(null),
};
