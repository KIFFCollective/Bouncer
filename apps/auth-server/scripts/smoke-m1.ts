// M1 smoke test: walks the invite-only account flow against a running auth server.
//
//   pnpm --filter auth-server dev                       (in one terminal)
//   node apps/auth-server/scripts/smoke-m1.ts           (in another)
//
// Settings (environment variables):
//   BASE_URL            default http://localhost:5180
//   BOOTSTRAP_EMAIL     must match the server's AUTH_BOOTSTRAP_EMAIL; default owner@example.com
//   BOOTSTRAP_PASSWORD  default smoke-test-password
//   SETUP_TOKEN         the server's AUTH_SETUP_TOKEN; needed only on the first run, when
//                       the bootstrap administrator does not exist yet
//
// It creates real accounts and an organization, so point it only at local or test servers.

const baseUrl = process.env.BASE_URL ?? "http://localhost:5180";
const bootstrapEmail = process.env.BOOTSTRAP_EMAIL ?? "owner@example.com";
const bootstrapPassword = process.env.BOOTSTRAP_PASSWORD ?? "smoke-test-password";
const setupToken = process.env.SETUP_TOKEN;
const runId = Date.now().toString(36);

/** A browser stand-in: keeps cookies between requests. */
class Client {
  private readonly cookies = new Map<string, string>();

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    const headers = new Headers();
    if (this.cookies.size > 0) {
      headers.set(
        "cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    if (body !== undefined) headers.set("content-type", "application/json");
    const response = await fetch(new URL(path, baseUrl), {
      method,
      headers,
      body: body === undefined ? null : JSON.stringify(body),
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
    const response = await this.request("GET", path);
    expectStatus(response, 200, `GET ${path}`);
    return (await response.json()) as T;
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

/**
 * Field errors from a page action. Void answers a failed action with 200 and the page
 * re-rendered, carrying the errors in its page data, not with a 4xx status.
 */
async function formErrors(response: Response): Promise<Record<string, string>> {
  if (response.status !== 200) return {};
  const html = await response.text();
  const match = /<script id="__VOID_PAGE_DATA__" type="application\/json">(.*?)<\/script>/s.exec(
    html,
  );
  if (match?.[1] === undefined) return {};
  const data = JSON.parse(match[1]) as { errors?: Record<string, string> };
  return data.errors ?? {};
}

async function expectRefused(response: Response, field: string, label: string): Promise<void> {
  const errors = await formErrors(response);
  check(field in errors, label, `status ${response.status}, errors ${JSON.stringify(errors)}`);
}

async function expectAccepted(response: Response, label: string): Promise<void> {
  const errors = await formErrors(response);
  check(
    response.status < 400 && Object.keys(errors).length === 0,
    label,
    `status ${response.status}, errors ${JSON.stringify(errors)}`,
  );
}

async function main(): Promise<void> {
  // 1. The bootstrap administrator signs in, or does first-time setup on the first run.
  const owner = new Client();
  let response = await owner.request("POST", "/login", {
    email: bootstrapEmail,
    password: bootstrapPassword,
  });
  if (response.status !== 303) {
    const ownerSignUp = { name: "Owner", email: bootstrapEmail, password: bootstrapPassword };
    response = await owner.request("POST", "/sign-up", ownerSignUp);
    await expectRefused(response, "email", "bootstrap sign-up without the setup token is refused");
    response = await owner.request("POST", "/sign-up", {
      ...ownerSignUp,
      setupToken: "wrong-".repeat(8),
    });
    await expectRefused(response, "email", "bootstrap sign-up with a wrong setup token is refused");
    if (setupToken === undefined) {
      check(false, "first-time setup", "set SETUP_TOKEN to the server's AUTH_SETUP_TOKEN");
      return;
    }
    response = await owner.request("POST", "/sign-up", { ...ownerSignUp, setupToken });
  }
  expectStatus(response, 303, "bootstrap administrator signs in or up");

  response = await owner.request("GET", "/account");
  expectStatus(response, 200, "account page loads when signed in");

  // 2. The bootstrap administrator creates an organization.
  response = await owner.request("POST", "/account?createOrganization", {
    name: `Smoke ${runId}`,
    slug: `smoke-${runId}`,
  });
  await expectAccepted(response, "bootstrap administrator creates an organization");
  const organizations = await owner.json<{ id: string; slug: string }[]>(
    "/api/auth/organization/list",
  );
  const organization = organizations.find((o) => o.slug === `smoke-${runId}`);
  check(organization !== undefined, "new organization is listed");
  if (organization === undefined) return;

  // 3. A stranger cannot sign up.
  const stranger = new Client();
  response = await stranger.request("POST", "/sign-up", {
    name: "Stranger",
    email: `stranger-${runId}@example.com`,
    password: "stranger-password",
  });
  await expectRefused(response, "email", "uninvited sign-up is refused");

  // 4. The owner invites someone; only the invitation link lets them sign up.
  const inviteeEmail = `invitee-${runId}@example.com`;
  response = await owner.request("POST", "/account?invite", {
    organizationId: organization.id,
    email: inviteeEmail,
    role: "member",
  });
  await expectAccepted(response, "owner invites a member");
  const sent = await owner.json<{ id: string; email: string }[]>(
    `/api/auth/organization/list-invitations?organizationId=${organization.id}`,
  );
  const invitationId = sent.find((i) => i.email === inviteeEmail)?.id;
  check(invitationId !== undefined, "owner sees the invitation id for the link");
  if (invitationId === undefined) return;

  const invitee = new Client();
  const inviteeSignUp = {
    name: "Invitee",
    email: inviteeEmail,
    password: "invitee-password",
  };
  response = await invitee.request("POST", "/sign-up", inviteeSignUp);
  await expectRefused(response, "email", "invited address without the link is refused");
  response = await invitee.request("POST", "/sign-up", {
    ...inviteeSignUp,
    email: `other-${runId}@example.com`,
    invitationId,
  });
  await expectRefused(response, "email", "invitation link for another address is refused");
  response = await invitee.request("POST", "/sign-up", { ...inviteeSignUp, invitationId });
  expectStatus(response, 303, "invited person signs up with the link");

  const invitations = await invitee.json<{ id: string; organizationId: string }[]>(
    "/api/auth/organization/list-user-invitations",
  );
  const invitation = invitations.find((i) => i.organizationId === organization.id);
  check(invitation !== undefined, "invitee sees the invitation");
  if (invitation !== undefined) {
    response = await invitee.request("POST", "/account?accept", { invitationId: invitation.id });
    await expectAccepted(response, "invitee accepts");
  }
  const joined = await invitee.json<{ id: string }[]>("/api/auth/organization/list");
  check(
    joined.some((o) => o.id === organization.id),
    "invitee is now a member",
  );

  // 5. Members cannot create organizations.
  response = await invitee.request("POST", "/account?createOrganization", {
    name: `Not allowed ${runId}`,
    slug: `not-allowed-${runId}`,
  });
  await expectRefused(response, "name", "a member cannot create an organization");

  // 6. Signing out ends the session.
  response = await invitee.request("POST", "/account?signOut", {});
  expectStatus(response, 303, "sign out redirects");
  response = await invitee.request("GET", "/account");
  check(
    response.status === 302 && (response.headers.get("location") ?? "").endsWith("/login"),
    "signed-out account page redirects to login",
  );

  // 7. A wrong password is refused without saying whether the account exists.
  response = await new Client().request("POST", "/login", {
    email: inviteeEmail,
    password: "wrong-password",
  });
  await expectRefused(response, "email", "wrong password is refused");

  // 8. The JWKS is published for apps to verify tokens (M4).
  const jwks = await owner.json<{ keys: unknown[] }>("/api/auth/jwks");
  check(jwks.keys.length > 0, "JWKS has at least one key");
}

await main();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;

// Makes this file a module so top-level await type-checks.
export {};
