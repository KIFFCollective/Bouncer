// M6 smoke test: sign-in with an outside identity (SPEC 17, S1), against a running auth
// server and a mock OAuth provider this script serves itself. No real provider is called.
//
//   pnpm --filter auth-server dev                       (in one terminal)
//   node apps/auth-server/scripts/smoke-m6.ts           (in another, after smoke-m1.ts)
//
// The auth server needs, in apps/auth-server/.env:
//   AUTH_OUTSIDE_PROVIDERS=mock
//   AUTH_MOCK_PROVIDER_URL=http://localhost:5190
//
// Settings (environment variables), as in smoke-m1.ts:
//   BASE_URL, BOOTSTRAP_EMAIL, BOOTSTRAP_PASSWORD, MOCK_PORT (default 5190)
//
// The bootstrap administrator must exist already (smoke-m1.ts creates it). It creates real
// accounts and an organization, so point it only at local or test servers.

import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const baseUrl = process.env.BASE_URL ?? "http://localhost:5180";
const bootstrapEmail = process.env.BOOTSTRAP_EMAIL ?? "owner@example.com";
const bootstrapPassword = process.env.BOOTSTRAP_PASSWORD ?? "smoke-test-password";
const mockPort = Number(process.env.MOCK_PORT ?? "5190");
const runId = Date.now().toString(36);

// ---------------------------------------------------------------------------------------
// Mock OAuth provider: authorize, token (with PKCE) and userinfo.

/** What the provider says about the person who "signs in" next. */
interface MockIdentity {
  sub: string;
  email: string;
  name: string;
}

let nextIdentity: MockIdentity | null = null;
const codes = new Map<string, { identity: MockIdentity; challenge: string; redirectUri: string }>();
const accessTokens = new Map<string, MockIdentity>();
let tokenRequests = 0;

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
      const redirectUri = url.searchParams.get("redirect_uri") ?? "";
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
      codes.set(code, { identity: nextIdentity, challenge, redirectUri });
      const target = new URL(redirectUri);
      target.searchParams.set("code", code);
      target.searchParams.set("state", url.searchParams.get("state") ?? "");
      response.writeHead(302, { location: target.href });
      response.end();
      return;
    }
    if (url.pathname === "/token" && request.method === "POST") {
      tokenRequests++;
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
      // The provider claims a verified email. Bouncer must ignore it (D18, D20, D21).
      // `id` is the subject Better Auth keys a plain OAuth 2 provider's accounts on.
      send(response, 200, { ...identity, id: identity.sub, email_verified: true });
      return;
    }
    send(response, 404, { error: "not_found" });
  })();
});

// ---------------------------------------------------------------------------------------
// Browser stand-in and checks, as in smoke-m1.ts.

class Client {
  private readonly cookies = new Map<string, string>();

  /** `form` posts like a native HTML form; `json` like Void's client fetch. */
  async request(
    method: string,
    target: string,
    options: { json?: unknown; form?: Record<string, string> } = {},
  ): Promise<Response> {
    const url = new URL(target, baseUrl);
    const headers = new Headers();
    // Cookies belong to the auth server only; the mock provider gets none.
    if (url.origin === new URL(baseUrl).origin && this.cookies.size > 0) {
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
    const response = await fetch(url, { method, headers, body, redirect: "manual" });
    if (url.origin === new URL(baseUrl).origin) {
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
    expectStatus(response, 200, `GET ${path}`);
    return (await response.json()) as T;
  }

  /** The signed-in user, or null. */
  async me(): Promise<{ id: string; email: string; emailVerified: boolean } | null> {
    const response = await this.request("GET", "/api/auth/get-session");
    if (response.status !== 200) return null;
    const session = (await response.json()) as {
      user?: { id: string; email: string; emailVerified: boolean };
    } | null;
    return session?.user ?? null;
  }

  /**
   * Presses an outside sign-in button and follows the browser's redirects: to the
   * provider, back to the auth server's callback, and to where the callback sends it.
   * Returns the final location on the auth server.
   */
  async outsideSignIn(
    identity: MockIdentity,
    page: "/login?outside" | "/sign-up?outside",
    form: Record<string, string>,
  ): Promise<string> {
    nextIdentity = identity;
    let response = await this.request("POST", page, { form: { provider: "mock", ...form } });
    for (let hop = 0; hop < 5; hop++) {
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || location === null) break;
      const next = new URL(location, response.url);
      const onAuth = next.origin === new URL(baseUrl).origin;
      // Stop at the auth server's own pages: the callback's destination.
      if (onAuth && !next.pathname.startsWith("/api/auth/")) return next.pathname + next.search;
      response = await this.request("GET", next.href);
    }
    nextIdentity = null;
    return `(no redirect to a page; status ${response.status})`;
  }
}

let failures = 0;

function check(ok: boolean, label: string, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === "" ? "" : `: ${detail}`}`);
  if (!ok) failures++;
}

function expectStatus(response: Response, status: number, label: string): void {
  check(response.status === status, label, `expected ${status}, got ${response.status}`);
}

function refused(location: string): boolean {
  // One generic error flag; Better Auth's code is in the URL only until the page strips it.
  return location.startsWith("/login?outside_error=1");
}

async function main(): Promise<void> {
  // 1. The bootstrap administrator signs in, creates an organization and invites someone.
  const owner = new Client();
  let response = await owner.request("POST", "/login", {
    json: { email: bootstrapEmail, password: bootstrapPassword },
  });
  expectStatus(response, 303, "bootstrap administrator signs in (run smoke-m1.ts first)");
  if (response.status !== 303) return;
  response = await owner.request("POST", "/account?createOrganization", {
    json: { name: `Outside ${runId}`, slug: `outside-${runId}` },
  });
  const organizations = await owner.json<{ id: string; slug: string }[]>(
    "/api/auth/organization/list",
  );
  const organization = organizations.find((o) => o.slug === `outside-${runId}`);
  check(organization !== undefined, "organization created");
  if (organization === undefined) return;

  const inviteeEmail = `outside-invitee-${runId}@example.com`;
  async function invite(email: string): Promise<string | undefined> {
    await owner.request("POST", "/account?invite", {
      json: { organizationId: organization?.id, email, role: "member" },
    });
    const sent = await owner.json<{ id: string; email: string }[]>(
      `/api/auth/organization/list-invitations?organizationId=${organization?.id}`,
    );
    return sent.find((i) => i.email === email)?.id;
  }
  const invitationId = await invite(inviteeEmail);
  check(invitationId !== undefined, "owner invites a member");
  if (invitationId === undefined) return;

  // 2. The login page offers the mock provider.
  response = await new Client().request("GET", "/login");
  check((await response.text()).includes("Sign in with Mock provider"), "login page offers it");

  // 3. An unknown outside identity without an invitation is refused (D21).
  const stranger = new Client();
  const strangerIdentity = {
    sub: `stranger-${runId}`,
    email: `stranger-${runId}@example.com`,
    name: "Stranger",
  };
  let location = await stranger.outsideSignIn(strangerIdentity, "/login?outside", {});
  check(refused(location), "unknown identity without an invitation is refused", location);
  check((await stranger.me()) === null, "no session for the refused identity");

  // 4. A wrong invitation id is refused.
  location = await stranger.outsideSignIn(strangerIdentity, "/sign-up?outside", {
    invitationId: "not-a-real-invitation",
  });
  check(refused(location), "a wrong invitation id is refused", location);

  // 5. The invitee signs up with the outside identity and the invitation (flow 2). The
  //    provider reports a different, "verified" email; the account takes the invited one.
  const invitee = new Client();
  const inviteeIdentity = {
    sub: `invitee-${runId}`,
    email: `provider-says-${runId}@example.com`,
    name: "Outside Invitee",
  };
  location = await invitee.outsideSignIn(inviteeIdentity, "/sign-up?outside", { invitationId });
  check(
    location === `/account?invitation=${invitationId}`,
    "invited identity signs up and lands on its invitation",
    location,
  );
  const created = await invitee.me();
  check(created?.email === inviteeEmail, "new user has the invitation's address", created?.email);
  check(created?.emailVerified === false, "the address is not marked verified (D21)");
  response = await invitee.request("GET", `/account?invitation=${invitationId}`);
  check(
    response.status === 200 && (await response.text()).includes(`Outside ${runId}`),
    "account page shows the invitation",
  );
  response = await invitee.request("POST", "/account?accept", { json: { invitationId } });
  check(response.status < 400, "invitee accepts the invitation", `status ${response.status}`);
  const joined = await invitee.json<{ id: string }[]>("/api/auth/organization/list");
  check(
    joined.some((o) => o.id === organization.id),
    "invitee is now a member",
  );

  // 6. The used invitation cannot create a second user with another identity.
  location = await new Client().outsideSignIn(
    { sub: `second-${runId}`, email: `second-${runId}@example.com`, name: "Second" },
    "/sign-up?outside",
    { invitationId },
  );
  check(refused(location), "a used invitation is refused", location);

  // 7. Signing out, then in again with the linked identity, gives the same user (flow 1).
  await invitee.request("POST", "/account?signOut", { json: {} });
  check((await invitee.me()) === null, "invitee signed out");
  location = await invitee.outsideSignIn(inviteeIdentity, "/login?outside", {});
  check(location === "/account", "linked identity signs in", location);
  check((await invitee.me())?.id === created?.id, "it is the same user");

  // 8. Takeover attempts: another identity whose provider email matches existing accounts
  //    gets nothing, with or without a fresh invitation for someone else (D18, D20).
  // Labels name the account, not the address, so real addresses never reach CI logs.
  const takenEmails = [
    ["the invitee's", inviteeEmail],
    ["the administrator's", bootstrapEmail],
    ["the invitee's provider", inviteeIdentity.email],
  ] as const;
  for (const [whose, email] of takenEmails) {
    const attacker = new Client();
    location = await attacker.outsideSignIn(
      { sub: `attacker-${runId}-${whose}`, email, name: "Attacker" },
      "/login?outside",
      {},
    );
    check(refused(location), `a provider email equal to ${whose} does not sign in`, location);
    check((await attacker.me()) === null, "no session for the attacker");
  }
  const otherInvitation = await invite(`outside-other-${runId}@example.com`);
  if (otherInvitation !== undefined) {
    const attacker = new Client();
    await attacker.outsideSignIn(
      { sub: `attacker2-${runId}`, email: inviteeEmail, name: "Attacker" },
      "/sign-up?outside",
      { invitationId: otherInvitation },
    );
    const user = await attacker.me();
    check(
      user !== null &&
        user.id !== created?.id &&
        user.email === `outside-other-${runId}@example.com`,
      "a matching provider email with another invitation creates a separate user",
      JSON.stringify(user),
    );
  }

  // 9. Refusals look the same: one generic message, whatever code Better Auth added.
  response = await new Client().request("GET", "/login?outside_error=1&error=signup_disabled");
  check(
    response.status === 200 && (await response.text()).includes("That sign-in did not work"),
    "the login page shows one generic message",
  );

  check(tokenRequests > 0, "the mock provider was used");
}

await new Promise<void>((resolve) => mock.listen(mockPort, resolve));
try {
  await main();
} finally {
  mock.close();
}

if (failures > 0) {
  console.log(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll checks passed.");
