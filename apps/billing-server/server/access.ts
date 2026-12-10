// Who may call what. Pure, so the rules are unit tested.

import { can, ErrorCode, type Principal } from "@kiffcollective/bouncer-core";

/**
 * Usage may be written only by a machine client holding `usage:write`.
 *
 * Tradeoff, flagged (DECISIONS): such a client may write for any organization and any
 * meter, because a machine token belongs to no organization. A leaked app secret can use
 * up another app's allowances until the operator deletes the client.
 */
export function mayWriteUsage(principal: Principal): boolean {
  return principal.kind === "client" && can(principal, "usage", "write");
}

/** Usage writers read any organization; people read the one they act for. */
export function mayReadAllowances(principal: Principal, orgId: string): boolean {
  if (mayWriteUsage(principal)) return true;
  return principal.orgId === orgId && can(principal, "billing", "read");
}

export function statusFor(code: ErrorCode): number {
  if (code === ErrorCode.OriginNotAllowed) return 403;
  if (code === ErrorCode.RateLimited) return 429;
  return code === ErrorCode.AuthUnavailable ? 503 : 401;
}
