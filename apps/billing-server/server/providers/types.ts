// The provider-neutral adapter (D30, D33). Provider code lives only in this folder. A
// provider handles money; it never decides what is allowed and never grants roles.

export interface UsageRecord {
  /** Idempotency key, the same on every attempt. */
  readonly id: string;
  readonly orgId: string;
  readonly meter: string;
  readonly value: number;
  readonly at: string;
}

/** A webhook is only a nudge to fetch current state, so it carries no state itself. */
export interface ProviderEvent {
  readonly eventId: string;
  readonly type: string;
  readonly customerId: string;
}

export interface ProviderSubscription {
  readonly planId: string;
  readonly status: "active" | "past_due" | "canceled";
}

export interface BillingProvider {
  readonly id: string;
  ensureCustomer(subject: { orgId: string; name: string }): Promise<{ customerId: string }>;
  checkoutUrl(orgId: string, planId: string, returnUrl: string): Promise<string>;
  portalUrl(orgId: string, returnUrl: string): Promise<string>;
  /** Must be safe to call twice with the same ids. */
  exportUsage(
    batch: readonly UsageRecord[],
  ): Promise<{ accepted: string[]; rejected: { id: string; why: string }[] }>;
  /** Verifies the signature and returns the events. Throws on a bad signature. */
  parseWebhook(request: Request): Promise<ProviderEvent[]>;
  /** The current truth, or null when the provider holds nothing for the customer. */
  fetchSubscription(customerId: string): Promise<ProviderSubscription | null>;
}
