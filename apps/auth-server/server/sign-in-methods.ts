// Rules for a user's sign-in methods (SPEC 17 flows 3 and 4, D22, D26). Kept free of
// Better Auth imports so they are easy to unit test; services/sign-in-methods.ts applies
// them.
//
// A sign-in method is one Better Auth `account` row: `credential` for email and password,
// or an outside identity such as `google` (SPEC 17 checked facts).

import { canLink, type OutsideProvider } from "./outside-providers.ts";

/** The provider id Better Auth gives email and password accounts. */
export const PASSWORD_PROVIDER_ID = "credential";

/**
 * D26: roles whose holders need two or more sign-in methods. Organization owner is the
 * first. Settled in M6 S2: the rule guards removal (an owner cannot drop below two) and the
 * account page warns an owner who has fewer; it does not lock anyone out or block
 * creating an organization (DECISIONS 2026-12-08).
 */
export const ROLES_NEEDING_TWO_METHODS: readonly string[] = ["owner"];

export interface SignInMethod {
  /** Better Auth's account row id, which unlinking takes. */
  readonly id: string;
  readonly providerId: string;
}

/** How many sign-in methods a user holding these roles (in any organization) needs. */
export function methodsRequired(roles: readonly string[]): number {
  return roles.some((role) => ROLES_NEEDING_TWO_METHODS.includes(role)) ? 2 : 1;
}

export type UnlinkDecision =
  | { readonly allowed: true; readonly method: SignInMethod }
  | { readonly allowed: false; readonly reason: "not_found" | "last_method" | "role_needs_two" };

/**
 * Whether the user may remove the method with this account row id (flow 4). Removing the
 * last method is refused (D22), and so is dropping below two for a role that needs two
 * (D26). Better Auth also refuses the last account itself (`allowUnlinkingAll` is off), so
 * D22 holds even if this check were skipped.
 */
export function decideUnlink(
  methods: readonly SignInMethod[],
  accountRowId: string,
  roles: readonly string[],
): UnlinkDecision {
  const method = methods.find((m) => m.id === accountRowId);
  if (method === undefined) return { allowed: false, reason: "not_found" };
  const remaining = methods.length - 1;
  if (remaining < 1) return { allowed: false, reason: "last_method" };
  if (remaining < methodsRequired(roles)) return { allowed: false, reason: "role_needs_two" };
  return { allowed: true, method };
}

/** The message shown for a refused removal. Names the rule, never another account. */
export function unlinkRefusal(reason: "not_found" | "last_method" | "role_needs_two"): string {
  switch (reason) {
    case "not_found":
      return "That sign-in method is not on your account.";
    case "last_method":
      return "You cannot remove your only way to sign in. Add another method first.";
    case "role_needs_two":
      return "Organization owners need at least two ways to sign in. Add another method first.";
  }
}

/** Providers the user may link now (flow 3): enabled for linking (D23) and not linked yet. */
export function linkableProviders(
  providers: readonly OutsideProvider[],
  methods: readonly SignInMethod[],
): OutsideProvider[] {
  const linked = new Set(methods.map((m) => m.providerId));
  return providers.filter((provider) => canLink(provider) && !linked.has(provider.id));
}
