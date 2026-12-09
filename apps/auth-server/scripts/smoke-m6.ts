// M6 smoke test: sign-in with an outside identity (SPEC 17, S1), linking and unlinking
// sign-in methods and invitations for existing accounts (S2), against a running auth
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

import { pageData } from "./page-data.ts";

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
    page: "/login?outside" | "/sign-up?outside" | "/account?link",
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
