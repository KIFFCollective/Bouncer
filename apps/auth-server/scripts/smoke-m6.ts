// M6 smoke test: sign-in with an outside identity (SPEC 17, S1), linking and unlinking
// sign-in methods and invitations for existing accounts (S2), Bluesky (atproto) sign-in and
// linking (S3), and Mastodon sign-in and linking (S5), against a running auth server, a mock
// OAuth provider, a mock Atmosphere network and mock Mastodon instances this script serves
// itself. No real provider is called.
//
//   pnpm --filter auth-server dev                       (in one terminal)
//   node apps/auth-server/scripts/smoke-m6.ts           (in another, after smoke-m1.ts)
//
// The auth server needs, in apps/auth-server/.env:
//   AUTH_OUTSIDE_PROVIDERS=mock,atproto,mastodon
//   AUTH_MOCK_PROVIDER_URL=http://localhost:5190
//   AUTH_ATPROTO_MOCK_URL=http://localhost:5191
//   AUTH_MASTODON_MOCK_URL=http://localhost:5192
//   AUTH_MASTODON_INSTANCES=a.mastodon.test,b.mastodon.test,old.mastodon.test
//
// Settings (environment variables), as in smoke-m1.ts:
//   BASE_URL, BOOTSTRAP_EMAIL, BOOTSTRAP_PASSWORD, MOCK_PORT (default 5190),
//   ATPROTO_MOCK_PORT (default 5191), MASTODON_MOCK_PORT (default 5192)
//
// The bootstrap administrator must exist already (smoke-m1.ts creates it). It creates real
// accounts and an organization, so point it only at local or test servers.

import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import { createMockAtproto } from "./mock-atproto.ts";
import { createMockMastodon } from "./mock-mastodon.ts";
import { pageData } from "./page-data.ts";

const baseUrl = process.env.BASE_URL ?? "http://localhost:5180";
const bootstrapEmail = process.env.BOOTSTRAP_EMAIL ?? "owner@example.com";
const bootstrapPassword = process.env.BOOTSTRAP_PASSWORD ?? "smoke-test-password";
const mockPort = Number(process.env.MOCK_PORT ?? "5190");
const atprotoMockPort = Number(process.env.ATPROTO_MOCK_PORT ?? "5191");
const mastodonMockPort = Number(process.env.MASTODON_MOCK_PORT ?? "5192");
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
// Mock Atmosphere network (scripts/mock-atproto.ts). The auth server reaches it through
// AUTH_ATPROTO_MOCK_URL; the browser stand-in calls it directly for the authorization page.

const atproto = createMockAtproto();

const atprotoServer = createServer((request, response) => {
  void (async () => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === "string") headers.set(name, value);
    }
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const answer = await atproto.handle(
      new Request(`http://localhost:${atprotoMockPort}${request.url ?? "/"}`, {
        method: request.method ?? "GET",
        headers,
        body: hasBody ? await readBody(request) : null,
      }),
    );
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(Buffer.from(await answer.arrayBuffer()));
  })();
});

// ---------------------------------------------------------------------------------------
// Mock Mastodon instances (scripts/mock-mastodon.ts), served the same way. The auth server
// reaches them through AUTH_MASTODON_MOCK_URL; the browser stand-in calls them directly.

const mastodon = createMockMastodon();

const mastodonServer = createServer((request, response) => {
  void (async () => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === "string") headers.set(name, value);
    }
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const answer = await mastodon.handle(
      new Request(`http://localhost:${mastodonMockPort}${request.url ?? "/"}`, {
        method: request.method ?? "GET",
        headers,
        body: hasBody ? await readBody(request) : null,
      }),
    );
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(Buffer.from(await answer.arrayBuffer()));
  })();
});

/** True for the mock Mastodon instances' hosts. */
function onMastodon(url: URL): boolean {
  return url.hostname.endsWith(".mastodon.test");
}

/** True for the mock Atmosphere network's hosts. */
function onAtproto(url: URL): boolean {
  return url.hostname.endsWith(".atproto.test");
}

// ---------------------------------------------------------------------------------------
// Browser stand-in and checks, as in smoke-m1.ts.

let loopbackNoted = false;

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
    let response: Response;
    try {
      response = await fetch(url, { method, headers, body, redirect: "manual" });
    } catch (error) {
      // atproto loopback clients must redirect to 127.0.0.1, and the auth server bounces
      // that to localhost (atproto-config.ts, loopbackBounce). Where the dev server only
      // listens on ::1 (Windows), go to localhost directly, as the bounce would.
      if (url.hostname !== "127.0.0.1") throw error;
      if (!loopbackNoted) console.log("note: 127.0.0.1 not listening; skipping the bounce");
      loopbackNoted = true;
      url.hostname = "localhost";
      return this.request(method, url.href, options);
    }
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
    page: "/login?outside" | "/sign-up?outside" | "/account?link",
    form: Record<string, string>,
  ): Promise<string> {
    nextIdentity = identity;
    const response = await this.request("POST", page, { form: { provider: "mock", ...form } });
    const result = await this.follow(response);
    nextIdentity = null;
    return result;
  }

  /**
   * Follows redirects as a browser would: to a provider, back to the auth server's
   * callback, and to where the callback sends it. Returns the final location on the auth
   * server. `stopAtCallback` returns the callback URL itself, unvisited.
   */
  async follow(response: Response, stopAtCallback = false): Promise<string> {
    for (let hop = 0; hop < 6; hop++) {
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || location === null) break;
      const next = new URL(location, response.url === "" ? baseUrl : response.url);
      const onAuth = next.origin === new URL(baseUrl).origin;
      // Stop at the auth server's own pages: the callback's destination.
      if (onAuth && !next.pathname.startsWith("/api/auth/")) return next.pathname + next.search;
      if (stopAtCallback && next.pathname === "/api/auth/atproto/callback") return next.href;
      if (stopAtCallback && next.pathname === "/api/auth/mastodon/callback") return next.href;
      if (onMastodon(next)) {
        response = await mastodon.handle(new Request(next));
        continue;
      }
      response = onAtproto(next)
        ? await atproto.handle(new Request(next))
        : await this.request("GET", next.href);
    }
    return `(no redirect to a page; status ${response.status})`;
  }

  /** Presses a Bluesky button with a handle and follows the redirects (see follow). */
  async blueskySignIn(
    handle: string,
    page: "/login?outside" | "/sign-up?outside" | "/account?link",
    form: Record<string, string> = {},
    stopAtCallback = false,
  ): Promise<string> {
    const response = await this.request("POST", page, {
      form: { provider: "atproto", handle, ...form },
    });
    return this.follow(response, stopAtCallback);
  }

  /** Presses a Mastodon button for an instance and follows the redirects (see follow). */
  async mastodonSignIn(
    instance: string,
    page: "/login?outside" | "/sign-up?outside" | "/account?link",
    form: Record<string, string> = {},
    stopAtCallback = false,
  ): Promise<string> {
    const response = await this.request("POST", page, {
      form: { provider: "mastodon", instance, ...form },
    });
    return this.follow(response, stopAtCallback);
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

  // ---- M6 S2: link and unlink (flows 3 and 4), D22, D26, D27.

  /** A refused page action renders the page with its form errors, keyed by field. */
  async function unlinkError(client: Client, accountId: string | undefined): Promise<string> {
    const result = await client.request("POST", "/account?unlink", { json: { accountId } });
    const errors = (await pageData(result)).errors as Record<string, string> | undefined;
    return errors?.accountId ?? "";
  }

  async function methods(client: Client): Promise<{ id: string; providerId: string }[]> {
    return client.json<{ id: string; providerId: string }[]>("/api/auth/list-accounts");
  }

  // 10. Better Auth's own unlink endpoint is off, so the account page's rules always apply.
  const [inviteeMethod] = await methods(invitee);
  response = await invitee.request("POST", "/api/auth/unlink-account", {
    json: { accountId: inviteeMethod?.id },
  });
  check(response.status === 404, "Better Auth's unlink endpoint is off", `${response.status}`);

  // 11. The only sign-in method cannot be removed (D22).
  const lastError = await unlinkError(invitee, inviteeMethod?.id);
  check(
    lastError.includes("only way to sign in"),
    "the last sign-in method cannot be removed",
    lastError,
  );
  check((await methods(invitee)).length === 1, "the method is still there");

  // 12. A member with a password links an outside identity (flow 3), signs in with it, and
  //     removes it again (flow 4).
  const memberEmail = `password-member-${runId}@example.com`;
  const memberInvitation = await invite(memberEmail);
  const member = new Client();
  response = await member.request("POST", "/sign-up", {
    json: {
      name: "Password Member",
      email: memberEmail,
      password: bootstrapPassword,
      invitationId: memberInvitation,
    },
  });
  expectStatus(response, 303, "a member signs up with a password");
  await member.request("POST", "/account?accept", { json: { invitationId: memberInvitation } });
  response = await member.request("GET", "/account");
  check((await response.text()).includes("Link Mock provider"), "account page offers linking");
  const memberIdentity = { sub: `member-link-${runId}`, email: memberEmail, name: "Linked" };
  location = await member.outsideSignIn(memberIdentity, "/account?link", {});
  check(location === "/account", "member links the outside identity", location);
  const linked = await methods(member);
  check(
    linked.length === 2 && linked.some((m) => m.providerId === "mock"),
    "the member now has two sign-in methods",
  );
  const memberUser = await member.me();
  const memberAgain = new Client();
  location = await memberAgain.outsideSignIn(memberIdentity, "/login?outside", {});
  check(
    location === "/account" && (await memberAgain.me())?.id === memberUser?.id,
    "the linked identity signs in as the member",
    location,
  );

  // 13. An identity already linked to another user cannot be linked again (D18).
  location = await member.outsideSignIn(inviteeIdentity, "/account?link", {});
  check(
    location.startsWith("/account?link_error=1"),
    "another user's identity is refused",
    location,
  );
  response = await member.request("GET", location);
  check(
    (await response.text()).includes("already belongs to another account"),
    "the account page says why the link was refused",
  );
  check((await methods(member)).length === 2, "nothing was linked");

  const mockMethod = linked.find((m) => m.providerId === "mock");
  const memberError = await unlinkError(member, mockMethod?.id);
  check(memberError === "", "member removes the outside identity", memberError);
  check((await methods(member)).length === 1, "one method is left");
  location = await new Client().outsideSignIn(memberIdentity, "/login?outside", {});
  check(refused(location), "the removed identity no longer signs in", location);

  // 14. Organization owners need two methods (D26): warned with one, and cannot drop to one.
  let ownerMethods = await methods(owner);
  if (ownerMethods.length < 2) {
    response = await owner.request("GET", "/account");
    check(
      (await response.text()).includes("Organization owners need at least 2"),
      "an owner with one method is warned",
    );
    location = await owner.outsideSignIn(
      { sub: `owner-link-${runId}`, email: bootstrapEmail, name: "Owner" },
      "/account?link",
      {},
    );
    check(location === "/account", "owner links a second method", location);
    ownerMethods = await methods(owner);
  }
  const ownerMock = ownerMethods.find((m) => m.providerId === "mock");
  const ownerError = await unlinkError(owner, ownerMock?.id);
  check(ownerError.includes("at least two"), "an owner cannot drop below two methods", ownerError);
  check((await methods(owner)).length === ownerMethods.length, "the owner's methods are unchanged");

  // 15. A person with an account accepts an invitation after signing in (D27), with a
  //     password and with an outside identity.
  await owner.request("POST", "/account?createOrganization", {
    json: { name: `Second ${runId}`, slug: `second-${runId}` },
  });
  const second = (
    await owner.json<{ id: string; slug: string }[]>("/api/auth/organization/list")
  ).find((o) => o.slug === `second-${runId}`);
  check(second !== undefined, "second organization created");
  async function inviteToSecond(email: string): Promise<string | undefined> {
    await owner.request("POST", "/account?invite", {
      json: { organizationId: second?.id, email, role: "member" },
    });
    const sent = await owner.json<{ id: string; email: string }[]>(
      `/api/auth/organization/list-invitations?organizationId=${second?.id}`,
    );
    return sent.find((i) => i.email === email)?.id;
  }
  const memberSecond = await inviteToSecond(memberEmail);
  const returning = new Client();
  response = await returning.request("GET", `/sign-up?invitation=${memberSecond}`);
  check(
    (await response.text()).includes(`/login?invitation=${memberSecond}`),
    "the invitation page offers signing in to accept",
  );
  response = await returning.request("POST", "/login", {
    json: { email: memberEmail, password: bootstrapPassword, invitationId: memberSecond },
  });
  check(
    response.headers.get("location") === `/account?invitation=${memberSecond}`,
    "signing in with a password lands on the invitation",
    `${response.headers.get("location")}`,
  );
  response = await returning.request("POST", "/account?accept", {
    json: { invitationId: memberSecond },
  });
  check(response.status < 400, "the existing member accepts it", `${response.status}`);

  const inviteeSecond = await inviteToSecond(inviteeEmail);
  const outsideReturning = new Client();
  location = await outsideReturning.outsideSignIn(inviteeIdentity, "/login?outside", {
    invitationId: inviteeSecond ?? "",
  });
  check(
    location === `/account?invitation=${inviteeSecond}`,
    "signing in with an outside identity lands on the invitation",
    location,
  );
  response = await outsideReturning.request("POST", "/account?accept", {
    json: { invitationId: inviteeSecond },
  });
  check(response.status < 400, "the outside user accepts it", `${response.status}`);
  const inviteeOrgs = await outsideReturning.json<{ id: string }[]>("/api/auth/organization/list");
  check(
    inviteeOrgs.some((o) => o.id === second?.id),
    "the outside user joined the second organization",
  );

  check(tokenRequests > 0, "the mock provider was used");

  // ---- M6 S3: Bluesky (atproto) sign-in, linking and unlinking.

  // 16. The login page offers Bluesky, with a handle field.
  response = await new Client().request("GET", "/login");
  const loginPage = await response.text();
  check(
    loginPage.includes("Sign in with Bluesky") && loginPage.includes('name="handle"'),
    "login page offers Bluesky with a handle field",
  );
  response = await new Client().request("GET", "/api/auth/sign-in/atproto");
  check(
    response.status === 404,
    "Better Auth's HTTP start for atproto is off",
    `${response.status}`,
  );

  // 17. An unknown Bluesky account without an invitation is refused (D21).
  const blueStranger = atproto.addIdentity(`stranger-${runId}`);
  const blueStrangerClient = new Client();
  location = await blueStrangerClient.blueskySignIn(blueStranger.handle, "/login?outside");
  check(refused(location), "unknown Bluesky account without an invitation is refused", location);
  check((await blueStrangerClient.me()) === null, "no session for it");

  // 18. A handle that does not resolve says so, and keeps the invitation.
  location = await new Client().blueskySignIn(`nobody-${runId}.atproto.test`, "/login?outside");
  check(location === "/login?outside_error=handle", "an unknown handle is reported", location);
  response = await new Client().request("GET", location);
  check(
    (await response.text()).includes("handle could not be found"),
    "the login page says the handle was not found",
  );

  // 19. An invited person signs up with Bluesky (flow 2) and lands on the invitation.
  const blueEmail = `bluesky-${runId}@example.com`;
  const blueInvitation = await invite(blueEmail);
  const blueAlice = atproto.addIdentity(`alice-${runId}`);
  const blueClient = new Client();
  const revocationsBefore = atproto.stats.revocations;
  location = await blueClient.blueskySignIn(blueAlice.handle, "/sign-up?outside", {
    invitationId: blueInvitation ?? "",
  });
  check(
    location === `/account?invitation=${blueInvitation}`,
    "invited Bluesky account signs up and lands on its invitation",
    location,
  );
  const blueUser = await blueClient.me();
  check(blueUser?.email === blueEmail, "the new user has the invitation's address");
  check(blueUser?.emailVerified === false, "the address is not marked verified (D21)");
  const blueMethods = await methods(blueClient);
  check(
    blueMethods.length === 1 &&
      blueMethods[0]?.providerId === "atproto" &&
      (blueMethods[0] as { accountId?: string }).accountId === blueAlice.did,
    "the sign-in method is keyed on the DID, not the handle (D18)",
    JSON.stringify(blueMethods),
  );
  check(
    atproto.stats.revocations > revocationsBefore,
    "the upstream grant is revoked after the callback (D24)",
  );
  response = await blueClient.request("GET", "/account");
  check((await response.text()).includes(blueAlice.did), "the account page shows the DID");

  // 20. Signing out, then in again with Bluesky, gives the same user (flow 1).
  await blueClient.request("POST", "/account?signOut", { json: {} });
  location = await blueClient.blueskySignIn(blueAlice.handle, "/login?outside");
  check(location === "/account", "the Bluesky account signs in again", location);
  check((await blueClient.me())?.id === blueUser?.id, "it is the same user");

  // 21. The authorization server cannot sign in someone else. A server reporting alice's
  //     DID (which lives on another server) is refused once the DID is re-resolved, and
  //     one reporting a different account than the sign-in was for is refused too.
  const blueMallory = atproto.addIdentity(`mallory-${runId}`, "pds2");
  atproto.setNext({ sub: blueAlice.did });
  const mallory = new Client();
  location = await mallory.blueskySignIn(blueMallory.handle, "/login?outside");
  check(refused(location), "a DID from another authorization server is refused", location);
  check((await mallory.me()) === null, "no session from the wrong authorization server");
  const blueBob = atproto.addIdentity(`bob-${runId}`);
  atproto.setNext({ sub: blueAlice.did });
  location = await mallory.blueskySignIn(blueBob.handle, "/login?outside");
  check(refused(location), "a different account than requested is refused", location);
  check((await mallory.me()) === null, "no session for the swapped account");

  // 22. A callback only works once, and only in the browser that started it (login CSRF).
  const starter = new Client();
  const callbackUrl = await starter.blueskySignIn(blueAlice.handle, "/login?outside", {}, true);
  const victim = new Client();
  location = await victim.follow(
    new Response(null, { status: 302, headers: { location: callbackUrl } }),
  );
  check(refused(location), "a callback from another browser is refused", location);
  check((await victim.me()) === null, "no session for the other browser");
  location = await starter.follow(
    new Response(null, { status: 302, headers: { location: callbackUrl } }),
  );
  check(location === "/account", "the starting browser completes the sign-in", location);
  location = await starter.follow(
    new Response(null, { status: 302, headers: { location: callbackUrl } }),
  );
  check(refused(location), "the same callback cannot be used twice", location);

  // 23. Cancelling at the authorization server goes back to the login page.
  atproto.setNext({ deny: true });
  location = await new Client().blueskySignIn(blueAlice.handle, "/login?outside");
  check(refused(location), "a cancelled Bluesky sign-in is refused", location);

  // 24. A member with a password links Bluesky (flow 3), signs in with it, and removes it
  //     (flow 4).
  response = await member.request("GET", "/account");
  check((await response.text()).includes("Link Bluesky"), "account page offers linking Bluesky");
  const blueMember = atproto.addIdentity(`member-${runId}`);
  location = await member.blueskySignIn(blueMember.handle, "/account?link");
  check(location === "/account", "member links a Bluesky account", location);
  const memberBlue = (await methods(member)).find((m) => m.providerId === "atproto");
  check(memberBlue !== undefined, "the member now has a Bluesky method");
  location = await new Client().blueskySignIn(blueMember.handle, "/login?outside");
  check(location === "/account", "the linked Bluesky account signs in", location);

  // 25. A Bluesky account linked to someone else cannot be linked again (D18).
  location = await member.blueskySignIn(blueAlice.handle, "/account?link");
  check(
    location.startsWith("/account?link_error=1"),
    "another user's Bluesky account is refused",
    location,
  );
  response = await member.request("GET", location);
  check(
    (await response.text()).includes("already belongs to another account"),
    "the account page says why",
  );

  // 26. A handle that does not resolve is reported on the account page.
  location = await member.blueskySignIn(`nobody-${runId}.atproto.test`, "/account?link");
  check(
    location === "/account?link_error=1&error=handle_not_found",
    "an unknown handle is reported when linking",
    location,
  );

  const memberBlueError = await unlinkError(member, memberBlue?.id);
  check(memberBlueError === "", "member removes the Bluesky account", memberBlueError);
  location = await new Client().blueskySignIn(blueMember.handle, "/login?outside");
  check(refused(location), "the removed Bluesky account no longer signs in", location);

  // 27. The Bluesky user's only method cannot be removed (D22), and another provider whose
  //     email equals the Bluesky user's address cannot take the account over (D18, D20).
  const blueLast = await unlinkError(blueClient, blueMethods[0]?.id);
  check(blueLast.includes("only way to sign in"), "the last Bluesky method stays", blueLast);
  const copycat = new Client();
  location = await copycat.outsideSignIn(
    { sub: `copycat-${runId}`, email: blueEmail, name: "Copycat" },
    "/login?outside",
    {},
  );
  check(refused(location), "another provider with the Bluesky user's email is refused", location);
  check((await copycat.me()) === null, "no session for it");

  check(atproto.stats.tokensIssued > 0, "the mock Atmosphere network was used");

  // ---- M6 S5: Mastodon sign-in, linking and unlinking, allowlisted instances only (D28).

  const instanceA = "a.mastodon.test";
  const instanceB = "b.mastodon.test";

  // 28. The login page offers Mastodon with the allowed instances; Better Auth's HTTP start
  //     is off.
  response = await new Client().request("GET", "/login");
  const loginWithMastodon = await response.text();
  check(
    loginWithMastodon.includes("Sign in with Mastodon") &&
      loginWithMastodon.includes('name="instance"') &&
      loginWithMastodon.includes(instanceA) &&
      loginWithMastodon.includes(instanceB),
    "login page offers Mastodon with the allowed instances",
  );
  response = await new Client().request("GET", "/api/auth/sign-in/mastodon");
  check(
    response.status === 404,
    "Better Auth's HTTP start for Mastodon is off",
    `${response.status}`,
  );

  // 29. An unknown Mastodon account without an invitation is refused (D21).
  const mastoStranger = mastodon.addAccount(instanceA, `stranger-${runId}`);
  mastodon.setNext({ account: mastoStranger });
  const mastoStrangerClient = new Client();
  location = await mastoStrangerClient.mastodonSignIn(instanceA, "/login?outside");
  check(refused(location), "unknown Mastodon account without an invitation is refused", location);
  check((await mastoStrangerClient.me()) === null, "no session for it");

  // 30. An instance that is not on the allowlist is never contacted (D28), and neither is
  //     one older than Mastodon 4.3.
  const registrationsBefore = mastodon.stats.registrations;
  location = await new Client().mastodonSignIn(`evil.mastodon.test`, "/login?outside");
  check(
    location === "/login?outside_error=instance",
    "an instance off the allowlist is refused",
    location,
  );
  location = await new Client().mastodonSignIn("mastodon.social", "/login?outside");
  check(
    location === "/login?outside_error=instance",
    "a real instance off the allowlist is refused",
    location,
  );
  response = await new Client().request("GET", "/login?outside_error=instance");
  check(
    (await response.text()).includes("not one this site accepts"),
    "the login page says the instance is not accepted",
  );
  mastodon.setOld("old.mastodon.test");
  location = await new Client().mastodonSignIn("old.mastodon.test", "/login?outside");
  check(
    location === "/login?outside_error=instance",
    "an instance older than 4.3 is refused",
    location,
  );
  check(
    mastodon.stats.registrations === registrationsBefore,
    "no app was registered on a refused instance",
  );

  // 31. An invited person signs up with Mastodon (flow 2) and lands on the invitation. The
  //     key is the instance and the account id, and the app was registered on first use.
  const mastoEmail = `mastodon-${runId}@example.com`;
  const mastoInvitation = await invite(mastoEmail);
  const mastoAlice = mastodon.addAccount(instanceA, `alice-${runId}`);
  const mastoClient = new Client();
  const revokedBefore = mastodon.stats.revocations;
  mastodon.setNext({ account: mastoAlice });
  location = await mastoClient.mastodonSignIn(instanceA, "/sign-up?outside", {
    invitationId: mastoInvitation ?? "",
  });
  check(
    location === `/account?invitation=${mastoInvitation}`,
    "invited Mastodon account signs up and lands on its invitation",
    location,
  );
  const mastoUser = await mastoClient.me();
  check(mastoUser?.email === mastoEmail, "the new user has the invitation's address");
  check(mastoUser?.emailVerified === false, "the address is not marked verified (D21)");
  const mastoMethods = await methods(mastoClient);
  check(
    mastoMethods.length === 1 &&
      mastoMethods[0]?.providerId === "mastodon" &&
      (mastoMethods[0] as { accountId?: string }).accountId === `${instanceA}/${mastoAlice.id}`,
    "the sign-in method is keyed on the instance and account id (D18)",
    JSON.stringify(mastoMethods),
  );
  check(mastodon.stats.revocations > revokedBefore, "the upstream token is revoked (D24)");
  response = await mastoClient.request("GET", "/account");
  check(
    (await response.text()).includes(`${instanceA}/${mastoAlice.id}`),
    "the account page shows the instance and account id",
  );

  // 32. Signing out, then in again with Mastodon, gives the same user (flow 1), reusing the app.
  await mastoClient.request("POST", "/account?signOut", { json: {} });
  const registrationsBeforeAgain = mastodon.stats.registrations;
  mastodon.setNext({ account: mastoAlice });
  location = await mastoClient.mastodonSignIn(instanceA, "/login?outside");
  check(location === "/account", "the Mastodon account signs in again", location);
  check((await mastoClient.me())?.id === mastoUser?.id, "it is the same user");
  check(mastodon.stats.registrations === registrationsBeforeAgain, "the registered app is reused");

  // 33. The same account id on another instance is another identity (D18).
  let mastoOther = mastodon.addAccount(instanceB, `alice-${runId}`);
  while (Number(mastoOther.id) < Number(mastoAlice.id)) {
    mastoOther = mastodon.addAccount(instanceB, `alice-${runId}`);
  }
  check(mastoOther.id === mastoAlice.id, "the other instance hands out the same id");
  mastodon.setNext({ account: mastoOther });
  const impostor = new Client();
  location = await impostor.mastodonSignIn(instanceB, "/login?outside");
  check(refused(location), "the same id on another instance does not sign in", location);
  check((await impostor.me()) === null, "no session for it");

  // 34. A callback only works once, and only in the browser that started it (login CSRF).
  mastodon.setNext({ account: mastoAlice });
  const mastoStarter = new Client();
  const mastoCallback = await mastoStarter.mastodonSignIn(instanceA, "/login?outside", {}, true);
  const mastoVictim = new Client();
  location = await mastoVictim.follow(
    new Response(null, { status: 302, headers: { location: mastoCallback } }),
  );
  check(refused(location), "a Mastodon callback from another browser is refused", location);
  check((await mastoVictim.me()) === null, "no session for the other browser");
  location = await mastoStarter.follow(
    new Response(null, { status: 302, headers: { location: mastoCallback } }),
  );
  check(location === "/account", "the starting browser completes the sign-in", location);
  location = await mastoStarter.follow(
    new Response(null, { status: 302, headers: { location: mastoCallback } }),
  );
  check(refused(location), "the same Mastodon callback cannot be used twice", location);

  // 35. Cancelling at the instance goes back to the login page.
  mastodon.setNext({ deny: true });
  location = await new Client().mastodonSignIn(instanceA, "/login?outside");
  check(refused(location), "a cancelled Mastodon sign-in is refused", location);

  // 36. An instance that forgot the app mid-flow (an administrator removed it) refuses the
  //     token request once; the next sign-in registers a new app and works.
  mastodon.setNext({ account: mastoAlice });
  const forgetter = new Client();
  const forgetCallback = await forgetter.mastodonSignIn(instanceA, "/login?outside", {}, true);
  mastodon.forgetApps(instanceA);
  const registrationsBeforeForget = mastodon.stats.registrations;
  location = await forgetter.follow(
    new Response(null, { status: 302, headers: { location: forgetCallback } }),
  );
  check(refused(location), "an app the instance forgot is refused", location);
  mastodon.setNext({ account: mastoAlice });
  const healed = new Client();
  location = await healed.mastodonSignIn(instanceA, "/login?outside");
  check(location === "/account", "the next sign-in registers a new app and works", location);
  check(mastodon.stats.registrations === registrationsBeforeForget + 1, "a new app was registered");

  // 37. A member with a password links Mastodon (flow 3), signs in with it, and removes it
  //     (flow 4).
  response = await member.request("GET", "/account");
  check((await response.text()).includes("Link Mastodon"), "account page offers linking Mastodon");
  const mastoMember = mastodon.addAccount(instanceB, `member-${runId}`);
  mastodon.setNext({ account: mastoMember });
  location = await member.mastodonSignIn(instanceB, "/account?link");
  check(location === "/account", "member links a Mastodon account", location);
  const memberMasto = (await methods(member)).find((m) => m.providerId === "mastodon");
  check(memberMasto !== undefined, "the member now has a Mastodon method");
  mastodon.setNext({ account: mastoMember });
  location = await new Client().mastodonSignIn(instanceB, "/login?outside");
  check(location === "/account", "the linked Mastodon account signs in", location);

  // 38. A Mastodon account linked to someone else cannot be linked again (D18), and an
  //     instance off the allowlist cannot be linked.
  mastodon.setNext({ account: mastoAlice });
  location = await member.mastodonSignIn(instanceA, "/account?link");
  check(
    location.startsWith("/account?link_error=1"),
    "another user's Mastodon account is refused",
    location,
  );
  response = await member.request("GET", location);
  check(
    (await response.text()).includes("already belongs to another account"),
    "the account page says why",
  );
  location = await member.mastodonSignIn("evil.mastodon.test", "/account?link");
  check(
    location === "/account?link_error=1&error=instance_unavailable",
    "an instance off the allowlist cannot be linked",
    location,
  );

  const memberMastoError = await unlinkError(member, memberMasto?.id);
  check(memberMastoError === "", "member removes the Mastodon account", memberMastoError);
  mastodon.setNext({ account: mastoMember });
  location = await new Client().mastodonSignIn(instanceB, "/login?outside");
  check(refused(location), "the removed Mastodon account no longer signs in", location);

  // 39. The Mastodon user's only method cannot be removed (D22), and another provider whose
  //     email equals the Mastodon user's address cannot take the account over (D18, D20).
  //     Mastodon gives no verified email; Bouncer never reads one.
  const mastoLast = await unlinkError(mastoClient, mastoMethods[0]?.id);
  check(mastoLast.includes("only way to sign in"), "the last Mastodon method stays", mastoLast);
  const mastoCopycat = new Client();
  location = await mastoCopycat.outsideSignIn(
    { sub: `masto-copycat-${runId}`, email: mastoEmail, name: "Copycat" },
    "/login?outside",
    {},
  );
  check(refused(location), "another provider with the Mastodon user's email is refused", location);
  check((await mastoCopycat.me()) === null, "no session for it");

  check(mastodon.stats.tokensIssued > 0, "the mock Mastodon instances were used");
}

await new Promise<void>((resolve) => mock.listen(mockPort, resolve));
await new Promise<void>((resolve) => atprotoServer.listen(atprotoMockPort, resolve));
await new Promise<void>((resolve) => mastodonServer.listen(mastodonMockPort, resolve));
try {
  await main();
} finally {
  mock.close();
  atprotoServer.close();
  mastodonServer.close();
}

if (failures > 0) {
  console.log(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll checks passed.");
