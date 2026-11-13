/** How a request proved who it is. */
export type CredentialKind = "session" | "apiKey" | "accessToken";

/**
 * Who is acting. A machine token acts as its OAuth client, so it is a `client`, not a
 * `user`, even when its `sub` claim looks like a user id.
 */
export type PrincipalKind = "user" | "apiKey" | "client";

/** A permission or OAuth scope, written as `resource:action`, for example `files:read`. */
export type Permission = `${string}:${string}`;

/** The one shape every app sees, whatever credential arrived. */
export interface Principal {
  /** User id, or client id for machine tokens. The only field to key data on. */
  readonly id: string;
  /**
   * The user's display name, for showing only: it can change at any time. Null when no
   * person is behind the credential (org-owned keys, machine tokens). Other details, such
   * as email, are not shared; an app that needs them asks the auth server.
   */
  readonly name: string | null;
  readonly kind: PrincipalKind;
  readonly credentialKind: CredentialKind;
  /** Session, key, or client id, for audit logs. */
  readonly credentialId: string;
  /** Owning user for user-owned API keys, otherwise null. */
  readonly ownerUserId: string | null;
  readonly orgId: string | null;
  readonly roles: readonly string[];
  /** Effective permissions, already intersected by the auth server rules. */
  readonly permissions: readonly Permission[];
}
