import type { ErrorCode, Principal } from "@kiffcollective/bouncer-core";

/**
 * What `authenticate()` found. A principal, or no principal with the reason. A null
 * `error` with no principal means the request carried no credential (anonymous).
 */
export type AuthResult =
  | { readonly principal: Principal; readonly error: null }
  | { readonly principal: null; readonly error: ErrorCode | null };
