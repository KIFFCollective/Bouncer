// Account operations used by the pages. Pages stay thin: they validate input, call one
// function here, and turn the result into a redirect or props (TECH_STACK principle 6).

import { isAPIError } from "better-auth/api";
import { INVITATION_HEADER, SETUP_TOKEN_HEADER } from "../auth-settings.ts";
import type { BouncerAuth } from "../void-auth.ts";

/** A failure the person can fix, with the form field it belongs to. */
export class AccountError extends Error {
  override name = "AccountError";
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

/** Response headers from Better Auth (mainly `Set-Cookie`) that the page must pass on. */
export type AuthHeaders = Headers;

export type InvitableRole = "member" | "admin";

export interface OrganizationSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly role: string;
  /** Pending invitations, only for owners and admins. */
  readonly pendingInvitations: readonly InvitationSummary[];
}

export interface InvitationSummary {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly expiresAt: string;
}

export interface InvitationForMe {
  readonly id: string;
  readonly organizationName: string;
  readonly role: string;
}

export interface AccountOverview {
  readonly user: { readonly id: string; readonly name: string; readonly email: string };
  readonly organizations: readonly OrganizationSummary[];
  readonly invitationsForMe: readonly InvitationForMe[];
}

export async function signIn(
  auth: BouncerAuth,
  headers: Headers,
  input: { email: string; password: string },
): Promise<AuthHeaders> {
  // One message for every failure, so the form never reveals which emails have accounts.
  const result = await withAccountErrors("email", "Email or password is incorrect.", () =>
    auth.api.signInEmail({ body: input, headers, returnHeaders: true }),
  );
  return result.headers;
}

export async function signUp(
  auth: BouncerAuth,
  headers: Headers,
  input: {
    name: string;
    email: string;
    password: string;
    invitationId: string | null;
    setupToken: string | null;
  },
): Promise<AuthHeaders> {
  // The sign-up hook in auth-options.ts reads the invitation id and setup token from
  // these headers. Only the form's values count, not headers the browser sent.
  const requestHeaders = new Headers(headers);
  requestHeaders.delete(INVITATION_HEADER);
  requestHeaders.delete(SETUP_TOKEN_HEADER);
  if (input.invitationId !== null) requestHeaders.set(INVITATION_HEADER, input.invitationId);
  if (input.setupToken !== null) requestHeaders.set(SETUP_TOKEN_HEADER, input.setupToken);
  const { invitationId: _invitation, setupToken: _token, ...body } = input;
  const result = await withAccountErrors("email", null, () =>
    auth.api.signUpEmail({ body, headers: requestHeaders, returnHeaders: true }),
  );
  return result.headers;
}

export async function signOut(auth: BouncerAuth, headers: Headers): Promise<AuthHeaders> {
  const result = await auth.api.signOut({ headers, returnHeaders: true });
  return result.headers;
}

export async function getAccountOverview(
  auth: BouncerAuth,
  headers: Headers,
  user: { id: string; name: string; email: string; emailVerified: boolean },
  linkedInvitationId: string | null = null,
): Promise<AccountOverview> {
  const [organizations, listed, linked] = await Promise.all([
    auth.api.listOrganizations({ headers }),
    // Better Auth lists invitations by email only for verified addresses, so an
    // unverified user (open sign-up) cannot see invitations meant for someone else.
    user.emailVerified ? auth.api.listUserInvitations({ headers }) : Promise.resolve([]),
    findInvitationForMe(auth, headers, linkedInvitationId),
  ]);
  // An invitation opened from its link is shown even when the address is unverified, as
  // after a first sign-in with an outside identity (SPEC 17 flow 2). Holding the id is the
  // proof, and Better Auth only returns it to its recipient.
  const invitations =
    linked === null || listed.some((invitation) => invitation.id === linked.id)
      ? listed
      : [...listed, linked];

  // One call per organization. Fine at v1 sizes; revisit if people join many organizations.
  const summaries = await Promise.all(
    organizations.map(async (organization): Promise<OrganizationSummary> => {
      const full = await auth.api.getFullOrganization({
        query: { organizationId: organization.id },
        headers,
      });
      const role = full?.members.find((member) => member.userId === user.id)?.role ?? "member";
      const canInvite = role === "owner" || role === "admin";
      const now = Date.now();
      return {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        role,
        pendingInvitations: canInvite
          ? (full?.invitations ?? [])
              .filter(
                (invitation) =>
                  invitation.status === "pending" && new Date(invitation.expiresAt).getTime() > now,
              )
              .map((invitation) => ({
                id: invitation.id,
                email: invitation.email,
                role: invitation.role,
                expiresAt: new Date(invitation.expiresAt).toISOString(),
              }))
          : [],
      };
    }),
  );

  const organizationNames = new Map(organizations.map((o) => [o.id, o.name]));
  return {
    user: { id: user.id, name: user.name, email: user.email },
    organizations: summaries,
    invitationsForMe: invitations
      .filter((invitation) => invitation.status === "pending")
      .map((invitation) => ({
        id: invitation.id,
        // The invitee is not a member yet, so the name may be unknown to them.
        organizationName:
          organizationNames.get(invitation.organizationId) ??
          ("organizationName" in invitation && typeof invitation.organizationName === "string"
            ? invitation.organizationName
            : "an organization"),
        role: invitation.role,
      })),
  };
}

/** The invitation with this id if the signed-in user is its recipient, otherwise null. */
async function findInvitationForMe(auth: BouncerAuth, headers: Headers, id: string | null) {
  if (id === null || id === "") return null;
  try {
    return await auth.api.getInvitation({ query: { id }, headers });
  } catch (error) {
    // Not found, expired, or meant for someone else: show nothing, reveal nothing.
    if (isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500) return null;
    throw error;
  }
}

export async function createOrganization(
  auth: BouncerAuth,
  headers: Headers,
  input: { name: string; slug: string },
): Promise<void> {
  await withAccountErrors("name", null, () =>
    auth.api.createOrganization({ body: input, headers }),
  );
}

export async function inviteMember(
  auth: BouncerAuth,
  headers: Headers,
  input: { organizationId: string; email: string; role: InvitableRole },
): Promise<void> {
  await withAccountErrors("email", null, () => auth.api.createInvitation({ body: input, headers }));
}

export async function acceptInvitation(
  auth: BouncerAuth,
  headers: Headers,
  invitationId: string,
): Promise<void> {
  await withAccountErrors("invitationId", null, () =>
    auth.api.acceptInvitation({ body: { invitationId }, headers }),
  );
}

/**
 * Turns Better Auth's expected failures (bad input, refused, conflict) into an
 * AccountError for the form. Anything else is a real fault and is rethrown.
 */
async function withAccountErrors<T>(
  field: string,
  fixedMessage: string | null,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500) {
      throw new AccountError(field, fixedMessage ?? error.body?.message ?? error.message);
    }
    throw error;
  }
}
