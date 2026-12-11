// Paparazzi P3 smoke test: an unknown MCP-style client signs in end to end against local
// Bouncer. Covers dynamic client registration for public native clients (PKCE, no secret,
// loopback redirect, always consent), the organization choice during authorization, an
// outside identity on the authorize path, offline_access refresh tokens, and the
// trailing-slash resource form MCP clients send, and the audience binding (D57): no
// authorization without a resource, and no other audience at the exchange or refresh.
//
//   pnpm --filter auth-server dev                       (terminal 1)
//   pnpm --filter demo-app dev                          (terminal 2)
//   node apps/demo-app/scripts/smoke-p3.ts              (terminal 3, after smoke-m1.ts)
//
// The auth server needs, in apps/auth-server/.env:
//   AUTH_OAUTH_RESOURCES=demo=http://localhost:5181,http://localhost:5182
//   AUTH_OAUTH_DCR=public
// and for the outside sign-in leg, the mock provider of smoke-m6:
//   AUTH_OUTSIDE_PROVIDERS=mock
//   AUTH_MOCK_PROVIDER_URL=http://localhost:5190
//
// Settings (environment variables), as in smoke-m4.ts:
//   AUTH_URL, APP_URL, BOOTSTRAP_EMAIL, BOOTSTRAP_PASSWORD, SETUP_TOKEN, MOCK_PORT
//
// It creates real accounts, organizations and OAuth clients, so point it only at local or
// test servers. Secrets and tokens are never printed.

import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { pageData } from "./page-data.ts";

const authUrl = process.env.AUTH_URL ?? "http://localhost:5180";
const appUrl = process.env.APP_URL ?? "http://localhost:5181";
const bootstrapEmail = process.env.BOOTSTRAP_EMAIL ?? "owner@example.com";
const bootstrapPassword = process.env.BOOTSTRAP_PASSWORD ?? "smoke-test-password";
const setupToken = process.env.SETUP_TOKEN;
const mockPort = Number(process.env.MOCK_PORT ?? "5190");
const runId = Date.now().toString(36);
const authOrigin = new URL(authUrl).origin;
const appOrigin = new URL(appUrl).origin;
// The second configured audience of the settings above, which every registration is linked to.
const otherAudience = process.env.OTHER_AUDIENCE ?? "http://localhost:5182";
const mockOrigin = `http://localhost:${mockPort}`;
// Loopback redirect of a native client. Nothing listens here: the script reads the code
// from the redirect's Location header.
const redirectUri = "http://localhost:59999/callback";
// The trailing-slash form of the audience, as an MCP TypeScript SDK client sends it
// (`URL.href` appends "/" to a pathless resource indicator; SDK issue #1968).
const slashedAudience = `${appOrigin}/`;

interface Principal {
  id: string;
  kind: string;
  orgId: string | null;
  permissions: string[];
}

// ---------------------------------------------------------------------------------------
// Mock OAuth provider: authorize, token (with PKCE) and userinfo, as in smoke-m6.ts.

/** What the provider says about the person who "signs in" next. */
interface MockIdentity {
  sub: string;
  email: string;
  name: string;
}

let nextIdentity: MockIdentity | null = null;
const codes = new Map<string, { identity: MockIdentity; challenge: string; redirectUri: string }>();
const accessTokens = new Map<string, MockIdentity>();

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

const mock = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? "/", `http://localhost:${mockPort}`);
    if (url.pathname === "/authorize") {
      const challenge = url.searchParams.get("code_challenge") ?? "";
      if (
        nextIdentity === null ||
        url.searchParams.get("client_id") !== "bouncer-smoke" ||
        url.searchParams.get("code_challenge_method") !== "S256" ||
        challenge === ""
      ) {
        send(response, 400, { error: "invalid_request" });
        return;
      }
      const code = randomBytes(16).toString("hex");
      codes.set(code, {
        identity: nextIdentity,
        challenge,
        redirectUri: url.searchParams.get("redirect_uri") ?? "",
      });
      const target = new URL(url.searchParams.get("redirect_uri") ?? "");
      target.searchParams.set("code", code);
      target.searchParams.set("state", url.searchParams.get("state") ?? "");
      response.writeHead(302, { location: target.href });
      response.end();
      return;
    }
    if (url.pathname === "/token" && request.method === "POST") {
      const form = new URLSearchParams(await readBody(request));
      const entry = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      const verifier = form.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      if (
        entry === undefined ||
        entry.challenge !== challenge ||
        entry.redirectUri !== form.get("redirect_uri")
      ) {
        send(response, 400, { error: "invalid_grant" });
        return;
      }
      const accessToken = randomBytes(16).toString("hex");
      accessTokens.set(accessToken, entry.identity);
      send(response, 200, {
        access_token: accessToken,
        refresh_token: randomBytes(16).toString("hex"),
        token_type: "Bearer",
        expires_in: 3600,
      });
      return;
    }
    if (url.pathname === "/userinfo") {
      const token = (request.headers.authorization ?? "").replace(/^Bearer /, "");
      const identity = accessTokens.get(token);
      if (identity === undefined) {
        send(response, 401, { error: "invalid_token" });
        return;
      }
      // A verified email the provider claims; Bouncer must never match on it (D18, D20).
      send(response, 200, { ...identity, id: identity.sub, email_verified: true });
      return;
    }
    send(response, 404, { error: "not_found" });
  })();
});

// ---------------------------------------------------------------------------------------
// A browser stand-in, as in smoke-m6.ts: keeps cookies, follows nothing on its own.

class Browser {
  private readonly cookies = new Map<string, string>();

  async request(
    method: string,
    target: string,
    options: { json?: unknown; form?: Record<string, string> } = {},
  ): Promise<Response> {
    const url = new URL(target, authUrl);
    const headers = new Headers({ accept: "text/html" });
    // Cookies belong to the auth server only; the mock provider gets none.
    if (url.origin === authOrigin && this.cookies.size > 0) {
      headers.set(
        "cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    let body: string | null = null;
    if (options.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.json);
    } else if (options.form !== undefined) {
      headers.set("content-type", "application/x-www-form-urlencoded");
      body = new URLSearchParams(options.form).toString();
    }
    if (method !== "GET" && url.origin === authOrigin) headers.set("origin", authOrigin);
    const response = await fetch(url, { method, headers, body, redirect: "manual" });
    if (url.origin === authOrigin) {
      for (const cookie of response.headers.getSetCookie()) {
        const [pair = ""] = cookie.split(";");
        const separator = pair.indexOf("=");
        const name = pair.slice(0, separator);
        const value = pair.slice(separator + 1);
        if (value === "" || /max-age=0/i.test(cookie)) this.cookies.delete(name);
        else this.cookies.set(name, value);
      }
    }
    return response;
  }

  async json<T>(path: string): Promise<T> {
    const response = await this.request("GET", path);
    if (response.status !== 200) throw new Error(`GET ${path} answered ${response.status}`);
    return (await response.json()) as T;
  }

  /**
   * Follows redirects as a browser would, to the provider and back, and returns the
   * first auth-server page (`/consent`, `/login`, …) it reaches, or "" when the chain
   * ends elsewhere. A 200 holding `{ url }` (Node's fetch, trap 9.21) is followed too.
   */
  async follow(response: Response): Promise<string> {
    for (let hop = 0; hop < 8; hop++) {
      let location = response.headers.get("location");
      if (location === null && response.status === 200) {
        const payload = (await response
          .clone()
          .json()
          .catch(() => null)) as { url?: unknown } | null;
        if (typeof payload?.url === "string") location = payload.url;
      }
      if (location === null) break;
      const next = new URL(location, response.url === "" ? authUrl : response.url);
      if (next.origin === mockOrigin) {
        response = await fetch(next, { redirect: "manual" });
        continue;
      }
      if (next.origin !== authOrigin) break;
      // A page the browser would render itself: stop there.
      if (!next.pathname.startsWith("/api/")) return next.pathname + next.search;
      response = await this.request("GET", next.pathname + next.search);
    }
    return "";
  }

  /** The signed-in user, or null. */
  async me(): Promise<{ id: string } | null> {
    const response = await this.request("GET", "/api/auth/get-session");
    if (response.status !== 200) return null;
    const session = (await response.json()) as { user?: { id: string } } | null;
    return session?.user ?? null;
  }
}

let failures = 0;

function check(ok: boolean, label: string, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === "" ? "" : `: ${detail}`}`);
  if (!ok) failures++;
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** Claims of a JWT, read without verifying: the demo-app call does that. */
function jwtClaims(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
}

function authorizePath(
  clientId: string,
  challenge: string,
  resource: string,
  scope: string,
): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    state: `state-${runId}`,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource,
  });
  return `/api/auth/oauth2/authorize?${params.toString()}`;
}

/**
 * Where an authorize response sends the browser, as smoke-m4 reads it: the Location
 * header, or the `{ url }` JSON Node's fetch gets instead of a redirect (trap 9.21).
 */
async function authorizeTarget(response: Response): Promise<URL | null> {
  const header = response.headers.get("location");
  if (header !== null) return new URL(header, authUrl);
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { url?: unknown } | null;
  return typeof body?.url === "string" ? new URL(body.url, authUrl) : null;
}

/** Starts an authorization signed out: returns the login page and the PKCE verifier. */
async function startAuthorization(
  browser: Browser,
  clientId: string,
  resource: string,
  scope: string,
): Promise<{ login: string; verifier: string }> {
  const proof = pkce();
  const response = await browser.request(
    "GET",
    authorizePath(clientId, proof.challenge, resource, scope),
  );
  return { login: await browser.follow(response), verifier: proof.verifier };
}

async function tokenRequest(
  form: Record<string, string>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(new URL("/api/auth/oauth2/token", authUrl), {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: new URLSearchParams(form).toString(),
  });
  return {
    status: response.status,
    body: (await response.json().catch(() => ({}))) as Record<string, unknown>,
  };
}

async function callApp(token: string): Promise<{ status: number; principal: Principal | null }> {
  const response = await fetch(new URL("/api/whoami", appUrl), {
    headers: { authorization: `Bearer ${token}` },
  });
  const body = (await response.json().catch(() => ({}))) as { principal?: Principal };
  return { status: response.status, principal: body.principal ?? null };
}

/**
 * Walks the pages of an authorization the browser is in the middle of: the organization
 * choice when it appears (its GET answers a redirect to the choice page), then consent.
 * Returns the code sent to the client, and whether the consent screen appeared: a
 * registered client never skips it.
 */
async function completeAuthorization(
  browser: Browser,
  target: string,
  organizationId: string,
  clientName: string,
): Promise<{ code: string | null; consentShown: boolean }> {
  let page = target;
  let consentShown = false;
  for (let step = 0; step < 6; step++) {
    if (!page.startsWith("/consent") && !page.startsWith("/choose-organization")) {
      return { code: null, consentShown };
    }
    const response = await browser.request("GET", page);
    // A redirect: the consent page bouncing to the organization choice, say.
    if (response.status !== 200) {
      const next = await browser.follow(response);
      if (next === "" || next === page) return { code: null, consentShown };
      page = next;
      continue;
    }
    const data = await pageData(response);
    const props = data.props as { oauthQuery?: string } | undefined;
    if (props?.oauthQuery === undefined) return { code: null, consentShown };
    if (page.startsWith("/choose-organization")) {
      const choice = await browser.request("POST", "/choose-organization?choose", {
        form: { oauthQuery: props.oauthQuery, organizationId },
      });
      page = await browser.follow(choice);
      continue;
    }
    consentShown = true;
    const consentProps = data.props as
      | { clientName?: string; anyAudience?: boolean; audiences?: Array<{ resource: string }> }
      | undefined;
    check(
      consentProps?.anyAudience === false &&
        consentProps.audiences?.length === 1 &&
        consentProps.audiences[0]?.resource === appOrigin,
      "the consent screen names the app the token is for",
      JSON.stringify(consentProps?.audiences),
    );
    // A query the provider did not sign shows nothing and switches nothing.
    const forged = new URLSearchParams(props.oauthQuery);
    forged.set("redirect_uri", "http://127.0.0.1:1/forged");
    for (const path of ["/consent", "/choose-organization"]) {
      const refused = await browser.request("GET", `${path}?${forged.toString()}`);
      check(refused.status === 302, `${path} refuses a tampered query`, `got ${refused.status}`);
    }
    check(
      consentProps?.clientName === clientName,
      "the consent screen names the client",
      JSON.stringify(consentProps?.clientName),
    );
    const answer = await browser.request("POST", "/consent?answer", {
      form: { oauthQuery: props.oauthQuery, decision: "accept" },
    });
    // The last redirect goes to the client itself, off this origin.
    const clientTarget = await authorizeTarget(answer);
    return { code: clientTarget?.searchParams.get("code") ?? null, consentShown };
  }
  return { code: null, consentShown };
}

async function main(): Promise<void> {
  // 1. The administrator signs in (smoke-m1 created the account) and makes two
  //    organizations, so an authorization has an organization to choose.
  const admin = new Browser();
  let response = await admin.request("POST", "/login", {
    json: { email: bootstrapEmail, password: bootstrapPassword },
  });
  if (response.status !== 303 && setupToken !== undefined) {
    response = await admin.request("POST", "/sign-up", {
      json: { name: "Owner", email: bootstrapEmail, password: bootstrapPassword, setupToken },
    });
  }
  check(response.status === 303, "administrator signs in", `got ${response.status}`);
  if (response.status !== 303) return;
  const adminUser = await admin.me();
  if (adminUser === null) return check(false, "administrator has a session");

  const orgs: Array<{ id: string; slug: string }> = [];
  for (const slug of [`p3-a-${runId}`, `p3-b-${runId}`]) {
    await admin.request("POST", "/account?createOrganization", { json: { name: slug, slug } });
    const list = await admin.json<{ id: string; slug: string }[]>("/api/auth/organization/list");
    const organization = list.find((o) => o.slug === slug);
    if (organization === undefined) return check(false, `organization ${slug} is created`);
    orgs.push(organization);
  }
  const chosen = orgs[0];
  const second = orgs[1];
  if (chosen === undefined || second === undefined) return check(false, "two organizations exist");

  // 2. Discovery advertises open registration.
  const metadata = (await (
    await fetch(new URL("/.well-known/oauth-authorization-server", authUrl))
  ).json()) as { registration_endpoint?: string };
  check(
    metadata.registration_endpoint === `${authUrl}/api/auth/oauth2/register`,
    "discovery advertises the registration endpoint",
    JSON.stringify(metadata.registration_endpoint ?? null),
  );

  // 3. A public native client registers itself, with no secret and a loopback redirect.
  const publicClient = {
    client_name: `smoke-p3-${runId}`,
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
    application_type: "native",
    scope: "openid offline_access demo:read demo:write",
  };
  const registration = await fetch(new URL("/api/auth/oauth2/register", authUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(publicClient),
  });
  const client = (await registration.json().catch(() => ({}))) as {
    client_id?: string;
    client_secret?: string;
  };
  check(
    registration.status === 201 &&
      client.client_id !== undefined &&
      client.client_secret === undefined,
    "a public native client registers itself and gets no secret",
    `got ${registration.status}`,
  );
  if (client.client_id === undefined) return;

  // 4. Everything that is not a public native client is refused.
  const { token_endpoint_auth_method: _absent, ...withoutMethod } = publicClient;
  for (const [label, body] of [
    [
      "a confidential client",
      { ...publicClient, token_endpoint_auth_method: "client_secret_basic" },
    ],
    ["a registration with no auth method", withoutMethod],
    [
      "a web client",
      {
        ...publicClient,
        application_type: "web",
        redirect_uris: ["https://client.example.com/callback"],
      },
    ],
    [
      "an https redirect",
      { ...publicClient, redirect_uris: ["https://client.example.com/callback"] },
    ],
    [
      "a non-loopback http redirect",
      { ...publicClient, redirect_uris: ["http://192.0.2.10:59999/callback"] },
    ],
    ["a registration that asks to skip consent", { ...publicClient, skip_consent: true }],
  ] as Array<[string, Record<string, unknown>]>) {
    const refused = await fetch(new URL("/api/auth/oauth2/register", authUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    check(refused.status === 400, `refuses ${label}`, `got ${refused.status}`);
  }

  // 5. The authorization code flow, signed out, with the trailing-slash resource MCP
  //    clients send. The organization choice comes before consent: a fresh session is in
  //    two organizations and neither is active.
  const person = new Browser();
  const firstStart = await startAuthorization(
    person,
    client.client_id,
    slashedAudience,
    "openid offline_access demo:read demo:write",
  );
  check(
    firstStart.login.startsWith("/login?"),
    "a signed-out browser is sent to the login page",
    firstStart.login,
  );
  const loginData = await pageData(await person.request("GET", firstStart.login));
  const loginProps = loginData.props as { oauthQuery?: string; providers?: unknown[] } | undefined;
  check(
    loginProps?.oauthQuery !== undefined && (loginProps.providers ?? []).length >= 1,
    "the login page offers the outside providers mid-authorization",
    JSON.stringify(loginProps?.providers ?? null),
  );
  response = await person.request("POST", "/login?authorize", {
    form: {
      email: bootstrapEmail,
      password: bootstrapPassword,
      oauthQuery: loginProps?.oauthQuery ?? "",
    },
  });
  const afterSignIn = await person.follow(response);
  check(
    afterSignIn.startsWith("/consent"),
    "signing in continues to the consent page",
    afterSignIn,
  );
  const first = await completeAuthorization(
    person,
    afterSignIn,
    chosen.id,
    publicClient.client_name,
  );
  check(first.consentShown, "consent is asked before any code is issued");
  check(first.code !== null, "consent sends the browser to the loopback client with a code");
  if (first.code === null) return;

  // 6. The code becomes tokens, with no client secret anywhere: PKCE is the client's
  //    proof. The resource is sent in the trailing-slash form again; the audience in the
  //    token must be the configured one without the slash.
  let tokens = await tokenRequest({
    grant_type: "authorization_code",
    code: first.code,
    client_id: client.client_id,
    redirect_uri: redirectUri,
    code_verifier: firstStart.verifier,
    resource: slashedAudience,
  });
  const accessToken = typeof tokens.body.access_token === "string" ? tokens.body.access_token : "";
  const refreshToken =
    typeof tokens.body.refresh_token === "string" ? tokens.body.refresh_token : "";
  const claims = jwtClaims(accessToken);
  check(
    tokens.status === 200 && accessToken.split(".").length === 3 && refreshToken !== "",
    "the public client gets a JWT and a refresh token (offline_access)",
    `got ${tokens.status} ${JSON.stringify(tokens.body.error ?? "")}`,
  );
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  check(
    audience.includes(appOrigin) && !audience.includes(slashedAudience),
    "the token's audience names the configured origin, never the slashed form",
    JSON.stringify(claims.aud),
  );
  check(
    claims.org_id === chosen.id,
    "the token acts for the chosen organization",
    JSON.stringify(claims.org_id),
  );
  check(
    typeof claims.scope === "string" && claims.scope.split(" ").includes("demo:read"),
    "the token carries the granted scopes",
    JSON.stringify(claims.scope),
  );
  let result = await callApp(accessToken);
  check(
    result.status === 200 &&
      result.principal?.id === adminUser.id &&
      result.principal?.orgId === chosen.id &&
      result.principal?.permissions.join() === "demo:read,demo:write",
    "demo-app accepts the token of the self-registered client",
    `got ${result.status} ${JSON.stringify(result.principal)}`,
  );

  // The audience is the authorized one and nothing else (D57). The person has consented,
  // so each authorization below answers with a code straight away.
  const freshCode = async () => {
    const proof = pkce();
    const target = await authorizeTarget(
      await person.request(
        "GET",
        authorizePath(client.client_id ?? "", proof.challenge, appOrigin, "openid demo:read"),
      ),
    );
    return { code: target?.searchParams.get("code") ?? "", code_verifier: proof.verifier };
  };
  const exchange = {
    grant_type: "authorization_code",
    client_id: client.client_id,
    redirect_uri: redirectUri,
  };
  const widened = await tokenRequest({
    ...exchange,
    ...(await freshCode()),
    resource: otherAudience,
  });
  check(
    widened.status === 400 && widened.body.error === "invalid_target",
    "the code exchange refuses an audience the authorization did not name",
    `got ${widened.status} ${JSON.stringify(widened.body.error ?? "")}`,
  );
  const unnamed = await tokenRequest({ ...exchange, ...(await freshCode()) });
  const unnamedAudience =
    typeof unnamed.body.access_token === "string"
      ? [jwtClaims(unnamed.body.access_token).aud].flat()
      : [];
  check(
    unnamedAudience.includes(appOrigin) && !unnamedAudience.includes(otherAudience),
    "a code exchange naming no resource gets the authorized audience only",
    `got ${unnamed.status} ${JSON.stringify(unnamedAudience)}`,
  );
  const widenedRefresh = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: client.client_id,
    resource: otherAudience,
  });
  check(
    widenedRefresh.status === 400 && widenedRefresh.body.error === "invalid_target",
    "the refresh grant refuses an audience the authorization did not name",
    `got ${widenedRefresh.status} ${JSON.stringify(widenedRefresh.body.error ?? "")}`,
  );

  // 7. The refresh grant, with the same slashed resource and still no secret.
  tokens = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: client.client_id,
    resource: slashedAudience,
  });
  const refreshed = typeof tokens.body.access_token === "string" ? tokens.body.access_token : "";
  check(
    tokens.status === 200 && refreshed !== "",
    "the refresh token is exchanged for a new access token",
    `got ${tokens.status}`,
  );
  result = await callApp(refreshed);
  check(
    result.status === 200 && result.principal?.orgId === chosen.id,
    "demo-app accepts the refreshed token",
    `got ${result.status}`,
  );
  const replayed = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: client.client_id,
    resource: slashedAudience,
  });
  check(
    replayed.status === 400,
    "a used refresh token is refused (rotation)",
    `got ${replayed.status}`,
  );

  // 8. A public client cannot be a machine client.
  const machine = await tokenRequest({
    grant_type: "client_credentials",
    client_id: client.client_id,
    resource: appOrigin,
  });
  check(
    machine.status >= 400,
    "a public client cannot use client_credentials",
    `got ${machine.status}`,
  );

  // 9. The normalization does not loosen matching: an unconfigured resource still fails
  //    closed at the authorize step, signed in or not.
  const strangerProof = pkce();
  const strangerTarget = await authorizeTarget(
    await person.request(
      "GET",
      authorizePath(
        client.client_id,
        strangerProof.challenge,
        `${appOrigin}/api/mcp`,
        "openid demo:read",
      ),
    ),
  );
  check(
    strangerTarget?.origin === new URL(redirectUri).origin &&
      strangerTarget.searchParams.get("error") === "invalid_target",
    "a resource that is no configured audience is refused with invalid_target",
    strangerTarget?.href ?? "",
  );

  // A self-registered client must name its audience (D57), signed in or not.
  for (const [label, browser] of [
    ["signed in", person],
    ["signed out", new Browser()],
  ] as const) {
    const path = new URL(
      authorizePath(client.client_id, pkce().challenge, appOrigin, "openid demo:read"),
      authUrl,
    );
    path.searchParams.delete("resource");
    const target = await authorizeTarget(await browser.request("GET", path.pathname + path.search));
    check(
      target?.origin === new URL(redirectUri).origin &&
        target.searchParams.get("error") === "invalid_target" &&
        target.searchParams.get("state") === `state-${runId}` &&
        !target.searchParams.has("code"),
      `a public client naming no resource is refused with invalid_target (${label})`,
      target?.href ?? "",
    );
  }

  // 10. An outside identity finishes an authorization (B4). The identity is linked to
  //     the administrator first, as smoke-m6 does; then a signed-out browser uses it
  //     mid-authorization with a SECOND registered client, and the resume cookie carries
  //     the signed query through the provider round trip. A second client, because
  //     consent is remembered per client: the first is already granted, and this leg
  //     must walk the choice and the consent screen again.
  const identity = {
    sub: `smoke-p3-${runId}`,
    email: `smoke-p3-${runId}@example.com`,
    name: "Smoke P3",
  };
  nextIdentity = identity;
  const linkedLanding = await admin.follow(
    await admin.request("POST", "/account?link", { form: { provider: "mock" } }),
  );
  check(
    linkedLanding.startsWith("/account"),
    "the mock identity is linked to the administrator",
    linkedLanding,
  );

  const secondRegistration = await fetch(new URL("/api/auth/oauth2/register", authUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...publicClient, client_name: `smoke-p3-outside-${runId}` }),
  });
  const secondClient = (await secondRegistration.json().catch(() => ({}))) as {
    client_id?: string;
  };
  check(
    secondRegistration.status === 201 && secondClient.client_id !== undefined,
    "a second public client registers itself",
    `got ${secondRegistration.status}`,
  );

  const outsider = new Browser();
  const outsideStart = await startAuthorization(
    outsider,
    secondClient.client_id ?? "",
    slashedAudience,
    "openid offline_access demo:read",
  );
  const outsiderData = await pageData(await outsider.request("GET", outsideStart.login));
  const outsiderQuery =
    (outsiderData.props as { oauthQuery?: string } | undefined)?.oauthQuery ?? "";
  const resume = await outsider.follow(
    await outsider.request("POST", "/login?outside", {
      form: { provider: "mock", oauthQuery: outsiderQuery },
    }),
  );
  check(
    resume.startsWith("/login?resume=1"),
    "the provider round trip lands on the resume page",
    resume,
  );
  const again = await outsider.follow(await outsider.request("GET", resume));
  check(
    again.startsWith("/consent") || again.startsWith("/choose-organization"),
    "the resumed authorization continues to the organization choice and consent",
    again,
  );
  const outside = await completeAuthorization(
    outsider,
    again,
    second.id,
    `smoke-p3-outside-${runId}`,
  );
  check(outside.consentShown, "the resumed authorization asks for consent");
  check(outside.code !== null, "the outside identity reaches a code");
  if (outside.code !== null) {
    tokens = await tokenRequest({
      grant_type: "authorization_code",
      code: outside.code,
      client_id: secondClient.client_id ?? "",
      redirect_uri: redirectUri,
      code_verifier: outsideStart.verifier,
      resource: slashedAudience,
    });
    const outsiderToken =
      typeof tokens.body.access_token === "string" ? tokens.body.access_token : "";
    result = await callApp(outsiderToken);
    check(
      tokens.status === 200 &&
        result.status === 200 &&
        result.principal?.id === adminUser.id &&
        result.principal?.orgId === second.id,
      "the token minted through the outside identity works and acts for the chosen organization",
      `got ${tokens.status} ${result.status}`,
    );
  }

  // 11. An unknown outside identity never gets a session (D21): the authorization stays
  //     on the login page, with the signed query restored so the person can try again.
  const unknownBrowser = new Browser();
  nextIdentity = {
    sub: `unknown-${runId}`,
    email: `unknown-${runId}@example.com`,
    name: "Unknown",
  };
  const unknownStart = await startAuthorization(
    unknownBrowser,
    client.client_id,
    slashedAudience,
    "openid demo:read",
  );
  const unknownData = await pageData(await unknownBrowser.request("GET", unknownStart.login));
  const unknownQuery = (unknownData.props as { oauthQuery?: string } | undefined)?.oauthQuery ?? "";
  const failure = await unknownBrowser.follow(
    await unknownBrowser.request("POST", "/login?outside", {
      form: { provider: "mock", oauthQuery: unknownQuery },
    }),
  );
  check(failure.startsWith("/login?outside_error=1"), "an unknown identity is refused", failure);
  const backToLogin = await pageData(await unknownBrowser.request("GET", failure));
  const restored = (backToLogin.props as { oauthQuery?: string } | undefined)?.oauthQuery;
  check(
    (await unknownBrowser.me()) === null && restored !== undefined && restored !== "",
    "no session was created and the authorization form is restored",
    JSON.stringify(restored ?? null),
  );
  nextIdentity = null;
}

await new Promise<void>((resolve) => mock.listen(mockPort, resolve));
try {
  await main();
} finally {
  mock.close();
}
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
