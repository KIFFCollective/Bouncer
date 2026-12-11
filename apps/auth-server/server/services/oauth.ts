// The OAuth provider's browser steps (sign-in during an authorization, consent) and client
// administration (SPEC 8, D10). Better Auth's OAuth provider does the protocol work; this
// file adapts it to the server's pages.

import type { BouncerAuth } from "../void-auth.ts";
import { APP_SCOPES, OIDC_SCOPES } from "../oauth-config.ts";
import type { OAuthResourceSetting } from "../auth-settings.ts";
import { canonicalResource } from "../oauth-gate.ts";
import { manifestFor } from "../permissions.ts";
import { AccountError, type AuthHeaders } from "./accounts.ts";
import { OUTSIDE_ERROR_PARAM } from "./outside-identity.ts";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { isAPIError } from "better-auth/api";

/**
 * Query parameter the login page adds after a failed sign-in during an authorization.
 * It is removed (as is the outside sign-in's own error flag) before the signed query goes
 * back to Better Auth, whose signature covers every other parameter.
 */
export const LOGIN_ERROR_PARAM = "bouncer_error";

/** The signed authorization query Better Auth put on the page URL, or null if none. */
export function signedOAuthQuery(url: string): string | null {
  const params = new URL(url).searchParams;
  if (!params.has("sig")) return null;
  params.delete(LOGIN_ERROR_PARAM);
  params.delete(OUTSIDE_ERROR_PARAM);
  return params.toString();
}

/** Whether the provider really signed this query and it has not expired. */
async function isVerifiedOAuthQuery(auth: BouncerAuth, oauthQuery: string): Promise<boolean> {
  const { secret } = await auth.$context;
  return typeof secret === "string" && verifyOAuthQueryParams(oauthQuery, secret);
}

/**
 * The signed query on a page URL, only if its signature and expiry check out. Anyone can
 * write a link with a `sig` parameter, so pages read the query through this before they
 * show or act on anything it names.
 */
export async function verifiedOAuthQuery(auth: BouncerAuth, url: string): Promise<string | null> {
  const query = signedOAuthQuery(url);
  return query !== null && (await isVerifiedOAuthQuery(auth, query)) ? query : null;
}

/**
 * A JSON request carrying `body`, for calls that continue an authorization. The
 * provider's authorize step refuses to run without a request, and Better Auth reads the
 * body from it, so it must match the body passed alongside (the page's own request holds
 * the native form). With JSON accepted, the provider returns `{ redirect, url }` instead
 * of throwing a redirect. Cookies and Origin come from the page's request.
 */
function jsonRequest(page: Request, body: unknown): { headers: Headers; request: Request } {
  const headers = new Headers(page.headers);
  headers.set("accept", "application/json");
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  const request = new Request(page.url, { method: "POST", headers, body: JSON.stringify(body) });
  return { headers, request };
}

/**
 * Better Auth answers calls that carry a `request` with a `Response`, and refusals then
 * arrive as error responses instead of thrown errors. This reads either shape. A refusal
 * becomes an AccountError; Better Auth's message is not shown, so nothing leaks.
 */
async function unwrap(result: unknown): Promise<{ headers: Headers; payload: unknown }> {
  let headers = new Headers();
  let payload: unknown = result;
  if (
    typeof result === "object" &&
    result !== null &&
    "headers" in result &&
    "response" in result
  ) {
    headers = result.headers instanceof Headers ? result.headers : headers;
    payload = result.response;
  }
  if (payload instanceof Response) {
    if (!payload.ok) throw new AccountError("email", "Email or password is incorrect.");
    for (const cookie of payload.headers.getSetCookie()) headers.append("set-cookie", cookie);
    payload = await payload.json().catch(() => null);
  }
  return { headers, payload };
}

function redirectUrl(response: unknown): string | null {
  return typeof response === "object" &&
    response !== null &&
    "url" in response &&
    typeof response.url === "string"
    ? response.url
    : null;
}

/**
 * Signs in and continues the authorization in `oauthQuery`. Returns the session cookies
 * and where to go next: the consent page, or the client with a code. `request` is the
 * page's own request: the provider's authorize step refuses to run without one.
 */
export async function signInForAuthorization(
  auth: BouncerAuth,
  request: Request,
  input: { email: string; password: string },
  oauthQuery: string,
): Promise<{ headers: AuthHeaders; next: string }> {
  try {
    // `oauth_query` is read by the provider's sign-in hook, outside the endpoint's schema.
    const body = { ...input, oauth_query: oauthQuery } as typeof input;
    const result: unknown = await auth.api.signInEmail({
      body,
      ...jsonRequest(request, body),
      returnHeaders: true,
    });
    const { headers, payload } = await unwrap(result);
    const next = redirectUrl(payload);
    if (next === null) throw new AccountError("email", "Email or password is incorrect.");
    return { headers, next };
  } catch (error) {
    if (isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500) {
      // One message for every failure, as on the normal login form.
      throw new AccountError("email", "Email or password is incorrect.");
    }
    throw error;
  }
}

/** An app a token can be issued for: its manifest name, if it has one, and its audience. */
export interface TokenAudience {
  readonly name: string | null;
  readonly resource: string;
}

export interface ConsentRequest {
  /** The apps the token is for. */
  readonly audiences: readonly TokenAudience[];
  /**
   * The request named no app, so the client may name any of `audiences` when it exchanges
   * the code (the plugin only holds it to resources the authorization request listed).
   * Only an administrator's confidential client gets here without one: a public client
   * is refused at authorize (public-client-resource.ts, D57).
   */
  readonly anyAudience: boolean;
  readonly clientName: string;
  readonly scopes: readonly string[];
  readonly redirectUri: string | null;
}

/**
 * What the consent page shows: which client asks for which scopes, for which app.
 * `oauthQuery` must come from `verifiedOAuthQuery`.
 */
export async function describeConsent(
  auth: BouncerAuth,
  headers: Headers,
  oauthQuery: string,
  configured: readonly OAuthResourceSetting[],
): Promise<ConsentRequest> {
  const params = new URLSearchParams(oauthQuery);
  const clientId = params.get("client_id") ?? "";
  const client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers });
  const origins = configured.map(({ origin }) => origin);
  const requested = params.getAll("resource").filter((value) => value !== "");
  const resources =
    requested.length === 0
      ? origins
      : [...new Set(requested.map((value) => canonicalResource(value, origins)))];
  return {
    audiences: resources.map((resource) => {
      const app = configured.find(({ origin }) => origin === resource)?.app ?? null;
      return { name: app === null ? null : (manifestFor(app)?.name ?? null), resource };
    }),
    anyAudience: requested.length === 0,
    clientName: client?.client_name ?? clientId,
    scopes: (params.get("scope") ?? "").split(" ").filter((s) => s !== ""),
    redirectUri: params.get("redirect_uri"),
  };
}

/** Records the person's answer and returns where the provider sends the browser next. */
export async function answerConsent(
  auth: BouncerAuth,
  request: Request,
  oauthQuery: string,
  accept: boolean,
): Promise<string> {
  const body = { accept, oauth_query: oauthQuery };
  const result: unknown = await auth.api.oauth2Consent({ body, ...jsonRequest(request, body) });
  const next = redirectUrl((await unwrap(result)).payload);
  if (next === null) throw new Error("oauth: consent returned no redirect");
  return next;
}

// ---------------------------------------------------------------------------------------
// Organization choice (Paparazzi P3, B3). A token acts for one organization, and a person
// in several with none active would get one with no role permissions (chooseMembership
// in services/principal.ts). The consent page bounces such a person to the choice page
// before they can grant anything, and the choice is stored where the whole server
// already reads it: the session's active organization.

/** One organization the person may act for, as the choice page shows it. */
export interface OrganizationChoice {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export async function listOrganizations(
  auth: BouncerAuth,
  headers: Headers,
): Promise<OrganizationChoice[]> {
  const organizations = (await auth.api.listOrganizations({ headers })) ?? [];
  return organizations.map((organization) => ({
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
  }));
}

/**
 * Checks the signed query first, so a forged or expired one changes nothing. Then
 * sets the active organization and continues the authorization with `/oauth2/continue`
 * (`postLogin: true`), whose signed query the plugin re-checks. Returns where the browser
 * goes next: back to the consent page, or straight to the client with a code.
 */
export async function chooseOrganization(
  auth: BouncerAuth,
  request: Request,
  oauthQuery: string,
  organizationId: string,
): Promise<string> {
  if (!(await isVerifiedOAuthQuery(auth, oauthQuery))) {
    throw new Error("oauth: the signed query is invalid or expired");
  }
  await auth.api.setActiveOrganization({ body: { organizationId }, headers: request.headers });
  const body = { postLogin: true, oauth_query: oauthQuery };
  const result: unknown = await auth.api.oauth2Continue({ body, ...jsonRequest(request, body) });
  let payload: unknown = result;
  if (
    typeof result === "object" &&
    result !== null &&
    "headers" in result &&
    "response" in result
  ) {
    payload = result.response;
  }
  if (payload instanceof Response) {
    if (!payload.ok) throw new Error("oauth: continuing after the choice was refused");
    payload = await payload.json().catch(() => null);
  }
  const next = redirectUrl(payload);
  if (next === null) throw new Error("oauth: continue returned no redirect");
  return next;
}

// ---------------------------------------------------------------------------------------
// Client administration. Only the bootstrap administrator may do this; the provider's
// `clientPrivileges` enforces it too (oauth-config.ts).

export type ClientKind = "web" | "machine";

export interface CreateClientInput {
  readonly kind: ClientKind;
  readonly name: string;
  /** Web clients: where the provider may send codes. */
  readonly redirectUris: readonly string[];
  /** Apps (token audiences) the client may get tokens for. */
  readonly resources: readonly string[];
  /** Web clients: scopes it may ask users for. Machine clients: scopes it gets. */
  readonly scopes: readonly string[];
  /** Web clients: a first-party app that skips the consent screen. */
  readonly firstParty: boolean;
}

export interface ClientSummary {
  readonly clientId: string;
  readonly name: string;
  readonly kind: ClientKind;
  readonly redirectUris: readonly string[];
  readonly scopes: readonly string[];
  readonly firstParty: boolean;
}

/** Creates a client and returns its secret, which is shown once and stored hashed. */
export async function createClient(
  auth: BouncerAuth,
  headers: Headers,
  allowedResources: readonly string[],
  input: CreateClientInput,
): Promise<{ clientId: string; clientSecret: string }> {
  const appScopes = new Set(APP_SCOPES);
  const userScopes = new Set([...OIDC_SCOPES, ...APP_SCOPES]);
  const allowed = input.kind === "machine" ? appScopes : userScopes;
  if (input.scopes.length === 0 || !input.scopes.every((s) => allowed.has(s))) {
    throw new AccountError("scopes", "Choose scopes from the list.");
  }
  if (input.resources.length === 0 || !input.resources.every((r) => allowedResources.includes(r))) {
    throw new AccountError("resources", "Choose at least one app this client may call.");
  }
  if (input.kind === "web" && input.redirectUris.length === 0) {
    throw new AccountError("redirectUris", "A web client needs at least one redirect URI.");
  }

  const common = {
    client_name: input.name,
    token_endpoint_auth_method: "client_secret_basic" as const,
    scope: input.scopes.join(" "),
    resources: [...input.resources],
  };
  const body =
    input.kind === "machine"
      ? {
          ...common,
          grant_types: ["client_credentials" as const],
          // The admin-assigned scopes (SPEC 10). Without them the provider refuses the
          // client_credentials grant.
          client_credentials_scopes: [...input.scopes],
        }
      : {
          ...common,
          grant_types: ["authorization_code" as const, "refresh_token" as const],
          redirect_uris: [...input.redirectUris],
          skip_consent: input.firstParty,
        };
  try {
    const created = await auth.api.adminCreateOAuthClient({ body, headers });
    if (created.client_secret === undefined) throw new Error("oauth: client has no secret");
    return { clientId: created.client_id, clientSecret: created.client_secret };
  } catch (error) {
    if (isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500) {
      throw new AccountError("name", oauthErrorMessage(error));
    }
    throw error;
  }
}

export async function listClients(auth: BouncerAuth, headers: Headers): Promise<ClientSummary[]> {
  const clients = (await auth.api.getOAuthClients({ headers })) ?? [];
  return clients.map((client) => ({
    clientId: client.client_id,
    name: client.client_name ?? client.client_id,
    kind: client.grant_types?.includes("client_credentials") === true ? "machine" : "web",
    redirectUris: client.redirect_uris ?? [],
    scopes: (client.scope ?? "").split(" ").filter((s) => s !== ""),
    firstParty: client.skip_consent === true,
  }));
}

export async function deleteClient(
  auth: BouncerAuth,
  headers: Headers,
  clientId: string,
): Promise<void> {
  try {
    await auth.api.deleteOAuthClient({ body: { client_id: clientId }, headers });
  } catch (error) {
    if (isAPIError(error) && error.statusCode >= 400 && error.statusCode < 500) {
      throw new AccountError("clientId", oauthErrorMessage(error));
    }
    throw error;
  }
}

/** OAuth errors carry `error_description`; Better Auth's own carry `message`. */
function oauthErrorMessage(error: { body?: unknown; message: string }): string {
  const body = error.body as { error_description?: unknown; message?: unknown } | undefined;
  if (typeof body?.error_description === "string" && body.error_description !== "") {
    return body.error_description;
  }
  if (typeof body?.message === "string" && body.message !== "") return body.message;
  return error.message !== "" ? error.message : "The request was refused.";
}
