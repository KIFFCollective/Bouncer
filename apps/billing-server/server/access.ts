// Who may call what. Pure, so the rules are unit tested.

import { can, ErrorCode, type Principal } from "@kiffcollective/bouncer-core";

/**
 * Usage may be written only by a machine client holding `usage:write`. Which meters it may
 * touch comes from the operator's client list (services/clients.ts).
 *
 * Trust assumption (SPEC 18): a registered client may act for any organization on its own
 * app's meters. A machine token belongs to no organization, and an app serves many.
 */
export function isUsageClient(principal: Principal): boolean {
  return principal.kind === "client" && can(principal, "usage", "write");
}

/** People read the organization they act for. Clients go through `isUsageClient`. */
export function mayReadAllowances(principal: Principal, orgId: string): boolean {
  return principal.orgId === orgId && can(principal, "billing", "read");
}

export function statusFor(code: ErrorCode): number {
  if (code === ErrorCode.OriginNotAllowed) return 403;
  if (code === ErrorCode.RateLimited) return 429;
  return code === ErrorCode.AuthUnavailable ? 503 : 401;
}
