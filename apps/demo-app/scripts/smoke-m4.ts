// M4 smoke test: the OAuth provider issues access tokens that demo-app accepts.
//
//   pnpm --filter auth-server dev                       (terminal 1)
//   pnpm --filter demo-app dev                          (terminal 2)
//   node apps/demo-app/scripts/smoke-m4.ts              (terminal 3)
//
// The auth server needs AUTH_OAUTH_RESOURCES naming demo-app's origin with the demo app
// id, so the audience carries demo's scopes as its allowlist (default
// demo=http://localhost:5181), plus OTHER_AUDIENCE (default http://localhost:5182) for
// the wrong-audience check. The allowlist checks below need the demo= form.
//
// Settings (environment variables), as in smoke-m2.ts:
//   AUTH_URL, APP_URL, BOOTSTRAP_EMAIL, BOOTSTRAP_PASSWORD, SETUP_TOKEN, OTHER_AUDIENCE
//
// It creates real accounts, an organization and OAuth clients, so point it only at local
// or test servers. Secrets and tokens are never printed.

import { createHash, randomBytes } from "node:crypto";

import { pageData } from "./page-data.ts";

const authUrl = process.env.AUTH_URL ?? "http://localhost:5180";
const appUrl = process.env.APP_URL ?? "http://localhost:5181";
const otherAudience = process.env.OTHER_AUDIENCE ?? "http://localhost:5182";
const bootstrapEmail = process.env.BOOTSTRAP_EMAIL ?? "owner@example.com";
const bootstrapPassword = process.env.BOOTSTRAP_PASSWORD ?? "smoke-test-password";
const setupToken = process.env.SETUP_TOKEN;
const runId = Date.now().toString(36);
const authOrigin = new URL(authUrl).origin;
const appOrigin = new URL(appUrl).origin;
// Nothing listens here: the script reads the code from the redirect's Location header.
// Web clients need an https redirect URI on a real host, even locally.
const redirectUri = "https://smoke-client.example/callback";

interface Principal {
  id: string;
  name: string | null;
  kind: string;
  credentialKind: string;
  credentialId: string;
  orgId: string | null;
  permissions: string[];
}

/** A browser stand-in for the auth server: keeps cookies, follows nothing on its own. */
class Browser {
  private readonly cookies = new Map<string, string>();

  async request(
    method: string,
    path: string,
    options: { json?: unknown; form?: Record<string, string> } = {},
  ): Promise<Response> {
    const headers = new Headers({ accept: "text/html" });
    if (this.cookies.size > 0) {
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
    if (method !== "GET") headers.set("origin", authOrigin);
    const response = await fetch(new URL(path, authUrl), {
      method,
      headers,
      body,
      redirect: "manual",
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (value === "" || /max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  async json<T>(path: string): Promise<T> {
    return (await (await this.request("GET", path)).json()) as T;
  }
}

let failures = 0;

function check(ok: boolean, label: string, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === "" ? "" : `: ${detail}`}`);
  if (!ok) failures++;
}

/** A string field from a JSON body, or "" when absent. */
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function location(response: Response): URL | null {
  const value = response.headers.get("location");
  return value === null ? null : new URL(value, authUrl);
}

/**
 * Where Better Auth's authorize endpoint sends the browser. Node's fetch always sends
 * `Sec-Fetch-Mode: cors`, which Better Auth treats as a script call and answers with
 * `{ redirect, url }`; a real browser navigation gets a 302 instead. Accept both.
 */
async function authorizeTarget(response: Response): Promise<URL | null> {
  const header = location(response);
  if (header !== null) return header;
  const body = (await response
    .clone()
    .json()
    .catch(() => null)) as { url?: unknown } | null;
  return typeof body?.url === "string" ? new URL(body.url, authUrl) : null;
}

function basic(clientId: string, secret: string): string {
  return `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(secret)}`).toString("base64")}`;
}

async function tokenRequest(
  clientId: string,
  secret: string,
  form: Record<string, string>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(new URL("/api/auth/oauth2/token", authUrl), {
    method: "POST",
    headers: {
      authorization: basic(clientId, secret),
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

async function callApp(
  token: string,
  method = "GET",
  path = "/api/whoami",
): Promise<{ status: number; principal: Principal | null; error: string | null }> {
  const response = await fetch(new URL(path, appUrl), {
    method,
    headers: { authorization: `Bearer ${token}` },
    ...(method === "GET" ? {} : { body: "{}" }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    principal?: Principal;
    error?: string;
  };
  return { status: response.status, principal: body.principal ?? null, error: body.error ?? null };
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The scope claim of a JWT, read without verifying: the demo-app call does that. */
function jwtScopes(token: string): string[] {
  const claims = JSON.parse(
    Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"),
  ) as { scope?: unknown };
  return typeof claims.scope === "string" ? claims.scope.split(" ") : [];
}

function authorizePath(clientId: string, challenge: string, resource: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid demo:read demo:write",
    state: `state-${runId}`,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource,
  });
  return `/api/auth/oauth2/authorize?${params.toString()}`;
}

async function main(): Promise<void> {
  // 1. Discovery documents at the root, with the origin as issuer.
  const oidc = (await (
    await fetch(new URL("/.well-known/openid-configuration", authUrl))
  ).json()) as {
    issuer?: string;
    jwks_uri?: string;
    token_endpoint?: string;
  };
  check(
    oidc.issuer === authOrigin && typeof oidc.jwks_uri === "string",
    "OpenID discovery names the origin as issuer",
    JSON.stringify(oidc).slice(0, 200),
  );
  const asMeta = await fetch(new URL("/.well-known/oauth-authorization-server", authUrl));
  check(asMeta.status === 200, "OAuth discovery (RFC 8414) answers", `got ${asMeta.status}`);

  // 2. The administrator signs in and makes an active organization (so their role is known).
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
  await admin.request("POST", "/account?createOrganization", {
    json: { name: `Smoke M4 ${runId}`, slug: `smoke-m4-${runId}` },
  });
  const orgs = await admin.json<{ id: string; slug: string }[]>("/api/auth/organization/list");
  const org = orgs.find((o) => o.slug === `smoke-m4-${runId}`);
  if (org === undefined) return check(false, "administrator creates an organization");
  await admin.request("POST", "/api/auth/organization/set-active", {
    json: { organizationId: org.id },
  });
  const adminUser = (await admin.json<{ user: { id: string } }>("/api/auth/get-session")).user;

  // 3. Clients: the administrator makes a web client and a machine client.
  const web = await admin.request("POST", "/api/clients", {
    json: {
      kind: "web",
      name: `smoke-web-${runId}`,
      redirectUris: [redirectUri],
      resources: [appOrigin, otherAudience],
      // billing:read is another app's scope, so the allowlist checks below can ask
      // for it: the demo audience must drop it (D49).
      scopes: ["openid", "demo:read", "demo:write", "billing:read"],
      firstParty: false,
    },
  });
  const webClient = (await web.json()) as {
    clientId?: string;
    clientSecret?: string;
    errors?: unknown;
  };
  check(
    web.status === 201 && webClient.clientSecret !== undefined,
    "admin creates a web client",
    `got ${web.status} ${JSON.stringify(webClient.errors ?? null)}`,
  );
  const machine = await admin.request("POST", "/api/clients", {
    json: {
      kind: "machine",
      name: `smoke-machine-${runId}`,
      redirectUris: [],
      resources: [appOrigin],
      scopes: ["demo:read"],
      firstParty: false,
    },
  });
  const machineClient = (await machine.json()) as { clientId?: string; clientSecret?: string };
  check(machine.status === 201, "admin creates a machine client", `got ${machine.status}`);
  if (webClient.clientId === undefined || webClient.clientSecret === undefined) return;
  if (machineClient.clientId === undefined || machineClient.clientSecret === undefined) return;
  const anonymous = await fetch(new URL("/api/clients", authUrl), {
    method: "POST",
    headers: { "content-type": "application/json", origin: authOrigin },
    body: "{}",
  });
  check(anonymous.status === 401, "only a signed-in admin can create clients");

  // 4. Authorization code flow, starting signed out: login, consent, code.
  const person = new Browser();
  const { verifier, challenge } = pkce();
  response = await person.request("GET", authorizePath(webClient.clientId, challenge, appOrigin));
  let next = await authorizeTarget(response);
  check(
    next?.pathname === "/login" && next.searchParams.has("sig"),
    "authorize sends a signed-out person to the login page",
    `got ${response.status} ${next?.pathname ?? (await response.clone().text()).slice(0, 300)}`,
  );
  if (next === null) return;
  const oauthQuery = next.search.slice(1);
  response = await person.request("POST", "/login?authorize", {
    form: { email: bootstrapEmail, password: "wrong-password", oauthQuery },
  });
  check(
    location(response)?.searchParams.has("bouncer_error") === true,
    "a wrong password returns to the login form",
    `got ${response.status} ${location(response)?.href ?? (await response.clone().text()).slice(0, 200)}`,
  );
  response = await person.request("POST", "/login?authorize", {
    form: { email: bootstrapEmail, password: bootstrapPassword, oauthQuery },
  });
  next = location(response);
  check(
    next?.pathname === "/consent",
    "signing in continues to the consent page",
    `got ${response.status} ${next?.href ?? ""}`,
  );
  if (next === null) return;
  // The admin belongs to several organizations, so a fresh session has no active one and
  // its tokens would carry no role. Pick one now; claims are read when the code is
  // exchanged.
  await person.request("POST", "/api/auth/organization/set-active", {
    json: { organizationId: org.id },
  });
  const consentPage = await pageData(await person.request("GET", next.pathname + next.search));
  const consentProps = consentPage.props as
    | { clientName?: string; oauthQuery?: string }
    | undefined;
  check(
    consentProps?.clientName === `smoke-web-${runId}`,
    "consent page names the client",
    JSON.stringify(consentProps?.clientName),
  );
  response = await person.request("POST", "/consent?answer", {
    form: { oauthQuery: consentProps?.oauthQuery ?? "", decision: "accept" },
  });
  next = location(response);
  const code = next?.searchParams.get("code") ?? null;
  check(
    next?.origin === new URL(redirectUri).origin &&
      code !== null &&
      next.searchParams.get("state") === `state-${runId}`,
    "accepting consent sends the browser to the client with a code",
    `got ${response.status} ${next?.origin ?? ""}`,
  );
  if (code === null) return;

  // 5. The code becomes an access token that demo-app accepts.
  let token = await tokenRequest(webClient.clientId, webClient.clientSecret, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource: appOrigin,
  });
  const accessToken = typeof token.body.access_token === "string" ? token.body.access_token : "";
  check(
    token.status === 200 && accessToken.split(".").length === 3,
    "the token endpoint issues a JWT access token",
    `got ${token.status} ${text(token.body.error)}`,
  );
  let result = await callApp(accessToken);
  check(
    result.status === 200 &&
      result.principal?.kind === "user" &&
      result.principal.credentialKind === "accessToken" &&
      result.principal.id === adminUser.id &&
      result.principal.credentialId === webClient.clientId &&
      result.principal.orgId === org.id &&
      result.principal.permissions.join() === "demo:read,demo:write",
    "demo-app accepts the user token",
    `got ${result.status} ${result.error ?? ""} ${JSON.stringify(result.principal)}`,
  );
  result = await callApp(accessToken, "POST", "/api/notes");
  check(result.status === 200, "a user token with demo:write can write", `got ${result.status}`);

  // 6. A token for another app is refused by demo-app. Consent is asked again, because
  //    it covers a different app.
  const second = pkce();
  response = await person.request(
    "GET",
    authorizePath(webClient.clientId, second.challenge, otherAudience),
  );
  let otherTarget = await authorizeTarget(response);
  if (otherTarget?.pathname === "/consent") {
    const page = await pageData(
      await person.request("GET", otherTarget.pathname + otherTarget.search),
    );
    response = await person.request("POST", "/consent?answer", {
      form: {
        oauthQuery: (page.props as { oauthQuery?: string } | undefined)?.oauthQuery ?? "",
        decision: "accept",
      },
    });
    otherTarget = location(response);
  }
  const otherCode = otherTarget?.searchParams.get("code") ?? null;
  check(otherCode !== null, "the client gets a code for another app", otherTarget?.origin ?? "");
  if (otherCode !== null) {
    token = await tokenRequest(webClient.clientId, webClient.clientSecret, {
      grant_type: "authorization_code",
      code: otherCode,
      redirect_uri: redirectUri,
      code_verifier: second.verifier,
      resource: otherAudience,
    });
    result = await callApp(text(token.body.access_token));
    check(
      result.status === 401 && result.error === "wrong_audience",
      "demo-app refuses a token for another app",
      `got ${result.status} ${result.error ?? ""}`,
    );
  }

  // 7. The demo audience's allowlist narrows requested scopes to demo's own manifest
  //    (D49): a mixed request loses another app's scope, and a request with nothing
  //    left after the allowlist is refused with invalid_scope.
  const mixed = pkce();
  response = await person.request(
    "GET",
    authorizePath(webClient.clientId, mixed.challenge, appOrigin).replace(
      "scope=openid+demo%3Aread+demo%3Awrite",
      "scope=openid+demo%3Aread+billing%3Aread",
    ),
  );
  let mixedTarget = await authorizeTarget(response);
  if (mixedTarget?.pathname === "/consent") {
    const page = await pageData(
      await person.request("GET", mixedTarget.pathname + mixedTarget.search),
    );
    response = await person.request("POST", "/consent?answer", {
      form: {
        oauthQuery: (page.props as { oauthQuery?: string } | undefined)?.oauthQuery ?? "",
        decision: "accept",
      },
    });
    mixedTarget = location(response);
  }
  const mixedCode = mixedTarget?.searchParams.get("code") ?? null;
  if (mixedCode === null) {
    check(
      false,
      "a mixed-scope request for the demo audience reaches a code",
      mixedTarget?.href ?? "",
    );
  } else {
    token = await tokenRequest(webClient.clientId, webClient.clientSecret, {
      grant_type: "authorization_code",
      code: mixedCode,
      redirect_uri: redirectUri,
      code_verifier: mixed.verifier,
      resource: appOrigin,
    });
    const mixedToken = typeof token.body.access_token === "string" ? token.body.access_token : "";
    const scopes = jwtScopes(mixedToken);
    check(
      token.status === 200 &&
        scopes.includes("demo:read") === true &&
        scopes.includes("billing:read") === false,
      "the demo audience drops another app's scope from the token",
      `got ${token.status} scopes ${scopes.join(" ")}`,
    );
    result = await callApp(mixedToken);
    check(
      result.status === 200 && result.principal?.permissions.join() === "demo:read",
      "demo-app sees only the narrowed scopes",
      `got ${result.status} ${JSON.stringify(result.principal)}`,
    );
  }
  const outside = pkce();
  response = await person.request(
    "GET",
    authorizePath(webClient.clientId, outside.challenge, appOrigin).replace(
      "scope=openid+demo%3Aread+demo%3Awrite",
      "scope=billing%3Aread",
    ),
  );
  const refusedTarget = await authorizeTarget(response);
  check(
    refusedTarget?.origin === new URL(redirectUri).origin &&
      refusedTarget.searchParams.get("error") === "invalid_scope",
    "a request entirely outside the demo allowlist is refused with invalid_scope",
    refusedTarget?.href ?? "",
  );

  // A first-party client skips the consent screen.
  const firstParty = await admin.request("POST", "/api/clients", {
    json: {
      kind: "web",
      name: `smoke-first-party-${runId}`,
      redirectUris: [redirectUri],
      resources: [appOrigin],
      scopes: ["openid", "demo:read"],
      firstParty: true,
    },
  });
  const firstPartyClient = (await firstParty.json()) as { clientId?: string };
  if (firstPartyClient.clientId !== undefined) {
    const fp = pkce();
    response = await person.request(
      "GET",
      authorizePath(firstPartyClient.clientId, fp.challenge, appOrigin).replace(
        "scope=openid+demo%3Aread+demo%3Awrite",
        "scope=openid+demo%3Aread",
      ),
    );
    const fpTarget = await authorizeTarget(response);
    check(
      fpTarget?.searchParams.get("code") !== null &&
        fpTarget?.searchParams.get("code") !== undefined,
      "a first-party client gets a code with no consent screen",
      fpTarget?.href ?? "",
    );
    // Only public clients must name a resource (D57); a confidential one still may not.
    const bare = new URL(
      authorizePath(firstPartyClient.clientId, pkce().challenge, appOrigin).replace(
        "scope=openid+demo%3Aread+demo%3Awrite",
        "scope=openid+demo%3Aread",
      ),
      authUrl,
    );
    bare.searchParams.delete("resource");
    const bareTarget = await authorizeTarget(
      await person.request("GET", bare.pathname + bare.search),
    );
    check(
      (bareTarget?.searchParams.get("code") ?? "") !== "",
      "a confidential client may still authorize without a resource",
      bareTarget?.href ?? "",
    );
  } else {
    check(false, "admin creates a first-party client", `got ${firstParty.status}`);
  }

  // Denying consent sends the person back to the client with access_denied.
  const third = pkce();
  response = await person.request(
    "GET",
    authorizePath(webClient.clientId, third.challenge, appOrigin).replace(
      "scope=openid+demo%3Aread+demo%3Awrite",
      "scope=openid+demo%3Aread",
    ) + "&prompt=consent",
  );
  const denyTarget = await authorizeTarget(response);
  if (denyTarget?.pathname === "/consent") {
    const page = await pageData(
      await person.request("GET", denyTarget.pathname + denyTarget.search),
    );
    response = await person.request("POST", "/consent?answer", {
      form: {
        oauthQuery: (page.props as { oauthQuery?: string } | undefined)?.oauthQuery ?? "",
        decision: "deny",
      },
    });
  }
  check(
    location(response)?.searchParams.get("error") === "access_denied",
    "denying consent returns access_denied to the client",
    location(response)?.href ?? denyTarget?.href ?? "",
  );

  // 8. A machine client gets only its admin-assigned scopes, as itself.
  token = await tokenRequest(machineClient.clientId, machineClient.clientSecret, {
    grant_type: "client_credentials",
    resource: appOrigin,
  });
  const machineToken = typeof token.body.access_token === "string" ? token.body.access_token : "";
  check(token.status === 200 && machineToken !== "", "a machine client gets a token");
  result = await callApp(machineToken);
  check(
    result.status === 200 &&
      result.principal?.kind === "client" &&
      result.principal.id === machineClient.clientId &&
      result.principal.name === null &&
      result.principal.permissions.join() === "demo:read",
    "demo-app sees the machine token as its client",
    `got ${result.status} ${result.error ?? ""} ${JSON.stringify(result.principal)}`,
  );
  result = await callApp(machineToken, "POST", "/api/notes");
  check(result.status === 403, "the machine token cannot write", `got ${result.status}`);
  token = await tokenRequest(machineClient.clientId, machineClient.clientSecret, {
    grant_type: "client_credentials",
    scope: "demo:write",
    resource: appOrigin,
  });
  check(token.status === 400, "a machine client cannot ask for unassigned scopes");
  token = await tokenRequest(webClient.clientId, webClient.clientSecret, {
    grant_type: "client_credentials",
    resource: appOrigin,
  });
  check(token.status >= 400, "a web client cannot use client credentials", `got ${token.status}`);

  // 9. Tokens without a resource are opaque, which the kit refuses (D5).
  token = await tokenRequest(machineClient.clientId, machineClient.clientSecret, {
    grant_type: "client_credentials",
  });
  if (token.status === 200) {
    result = await callApp(text(token.body.access_token));
    check(
      result.status === 401 && result.error === "invalid_credential",
      "demo-app refuses an opaque token",
      `got ${result.status} ${result.error ?? ""}`,
    );
  } else {
    check(true, "a token without a resource is refused at issue");
  }
}

await main();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
