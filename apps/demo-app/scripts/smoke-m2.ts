// M2 smoke test: one login on the auth server works on demo-app through the kit.
//
//   pnpm --filter auth-server dev                       (terminal 1)
//   pnpm --filter demo-app dev                          (terminal 2)
//   node apps/demo-app/scripts/smoke-m2.ts              (terminal 3)
//
// Settings (environment variables):
//   AUTH_URL             default http://localhost:5180
//   APP_URL              default http://localhost:5181
//   BOOTSTRAP_EMAIL      must match the auth server's AUTH_BOOTSTRAP_EMAIL; default owner@example.com
//   BOOTSTRAP_PASSWORD   default smoke-test-password
//   SETUP_TOKEN          the auth server's AUTH_SETUP_TOKEN; needed only when the bootstrap
//                        administrator does not exist yet
//   EXPECT_COOKIE_DOMAIN when set (for example kiff.website), checks the session cookie is
//                        scoped to that parent domain
//
// The cookie jar sends every cookie to both apps. That is what a browser does on
// localhost (cookies ignore ports) and on subdomains of the cookie domain.
//
// It creates real accounts and an organization, so point it only at local or test servers.

const authUrl = process.env.AUTH_URL ?? "http://localhost:5180";
const appUrl = process.env.APP_URL ?? "http://localhost:5181";
const bootstrapEmail = process.env.BOOTSTRAP_EMAIL ?? "owner@example.com";
const bootstrapPassword = process.env.BOOTSTRAP_PASSWORD ?? "smoke-test-password";
const setupToken = process.env.SETUP_TOKEN;
const expectCookieDomain = process.env.EXPECT_COOKIE_DOMAIN;
const runId = Date.now().toString(36);
const appOrigin = new URL(appUrl).origin;
const authOrigin = new URL(authUrl).origin;

interface Principal {
  id: string;
  name: string | null;
  orgId: string | null;
  roles: string[];
  permissions: string[];
}

/** A browser stand-in: keeps cookies between requests and sends them to both apps. */
class Client {
  private readonly cookies = new Map<string, string>();
  readonly setCookies: string[] = [];

  cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  async request(
    base: string,
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const headers = new Headers(options.headers);
    if (this.cookies.size > 0) {
      headers.set(
        "cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    if (options.body !== undefined) headers.set("content-type", "application/json");
    const response = await fetch(new URL(path, base), {
      method,
      headers,
      body: options.body === undefined ? null : JSON.stringify(options.body),
      redirect: "manual",
    });
    for (const cookie of response.headers.getSetCookie()) {
      this.setCookies.push(cookie);
      const [pair = ""] = cookie.split(";");
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (value === "" || /max-age=0/i.test(cookie)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  auth(method: string, path: string, body?: unknown): Promise<Response> {
    return this.request(authUrl, method, path, body === undefined ? {} : { body });
  }

  /** Better Auth's own endpoints need an Origin it trusts on cookie-authenticated writes. */
  betterAuth(path: string, body: unknown): Promise<Response> {
    return this.request(authUrl, "POST", path, { body, headers: { origin: authOrigin } });
  }

  app(
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ) {
    return this.request(appUrl, method, path, options);
  }

  async whoami(): Promise<{ status: number; principal: Principal | null; error: string | null }> {
    const response = await this.app("GET", "/api/whoami");
    const body = (await response.json().catch(() => ({}))) as {
      principal?: Principal;
      error?: string;
    };
    return {
      status: response.status,
      principal: body.principal ?? null,
      error: body.error ?? null,
    };
  }
}

let failures = 0;

function check(ok: boolean, label: string, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === "" ? "" : `: ${detail}`}`);
  if (!ok) failures++;
}

async function expectError(response: Response, status: number, error: string, label: string) {
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  check(
    response.status === status && body.error === error,
    label,
    `got ${response.status} ${JSON.stringify(body)}`,
  );
}

/** Page data from a Void page (see smoke-m1: failed actions answer 200 with errors). */
async function pageData(response: Response): Promise<Record<string, unknown>> {
  const html = await response.text();
  const match = /<script id="__VOID_PAGE_DATA__" type="application\/json">(.*?)<\/script>/s.exec(
    html,
  );
  return match?.[1] === undefined ? {} : (JSON.parse(match[1]) as Record<string, unknown>);
}

async function signInOwner(owner: Client): Promise<boolean> {
  let response = await owner.auth("POST", "/login", {
    email: bootstrapEmail,
    password: bootstrapPassword,
  });
  if (response.status !== 303 && setupToken !== undefined) {
    response = await owner.auth("POST", "/sign-up", {
      name: "Owner",
      email: bootstrapEmail,
      password: bootstrapPassword,
      setupToken,
    });
  }
  check(response.status === 303, "owner signs in on the auth server", `got ${response.status}`);
  return response.status === 303;
}

async function main(): Promise<void> {
  // 1. Anonymous requests get nothing.
  const anonymous = new Client();
  const anon = await anonymous.whoami();
  check(anon.status === 401 && anon.error === "unauthenticated", "anonymous whoami is 401");
  const anonPage = await pageData(await anonymous.app("GET", "/"));
  check(
    (anonPage.props as { principal?: unknown } | undefined)?.principal === null,
    "anonymous page shows no principal",
    JSON.stringify(anonPage.props),
  );

  // 2. The owner signs in once, on the auth server only.
  const owner = new Client();
  if (!(await signInOwner(owner))) return;
  if (expectCookieDomain !== undefined) {
    const session = owner.setCookies.find((c) => c.includes("session_token="));
    check(
      session !== undefined &&
        new RegExp(`;\\s*domain=\\.?${expectCookieDomain.replace(/\./g, "\\.")}(;|$)`, "i").test(
          session,
        ),
      `session cookie is scoped to ${expectCookieDomain}`,
      session?.replace(/session_token=[^;]*/, "session_token=<redacted>") ?? "no session cookie",
    );
  }

  // 3. A fresh organization, made active, so the owner's role is known.
  let response = await owner.auth("POST", "/account?createOrganization", {
    name: `Smoke M2 ${runId}`,
    slug: `smoke-m2-${runId}`,
  });
  const orgsResponse = await owner.auth("GET", "/api/auth/organization/list");
  const orgs = (await orgsResponse.json()) as { id: string; slug: string }[];
  const org = orgs.find((o) => o.slug === `smoke-m2-${runId}`);
  check(org !== undefined, "owner creates an organization");
  if (org === undefined) return;
  response = await owner.betterAuth("/api/auth/organization/set-active", {
    organizationId: org.id,
  });
  check(response.status === 200, "owner sets it active", `got ${response.status}`);

  // 4. The same session works on demo-app.
  const me = await owner.whoami();
  check(
    me.status === 200 &&
      me.principal?.orgId === org.id &&
      typeof me.principal.name === "string" &&
      me.principal.roles.includes("owner") &&
      me.principal.permissions.includes("demo:write"),
    "demo-app sees the owner with owner permissions",
    `got ${me.status} ${JSON.stringify(me.principal)}`,
  );
  const ownerPage = await pageData(await owner.app("GET", "/"));
  check(
    (ownerPage.props as { canWrite?: boolean } | undefined)?.canWrite === true,
    "demo-app page sees the owner",
  );

  // 5. Writes: same origin passes, anything else is refused by the kit.
  response = await owner.app("POST", "/api/notes", { body: {}, headers: { origin: appOrigin } });
  check(response.status === 200, "same-origin write passes", `got ${response.status}`);
  response = await owner.app("POST", "/api/notes", {
    body: {},
    headers: { "sec-fetch-site": "same-origin" },
  });
  check(response.status === 200, "write with Sec-Fetch-Site: same-origin passes");
  for (const [label, headers] of [
    ["cross-origin write is refused", { origin: "https://evil.example.com" }],
    ["write from the auth server's origin is refused", { origin: authOrigin }],
    ["write with no Origin is refused", {}],
    ["write with Sec-Fetch-Site: same-site is refused", { "sec-fetch-site": "same-site" }],
  ] as const) {
    response = await owner.app("POST", "/api/notes", { body: {}, headers });
    await expectError(response, 403, "origin_not_allowed", label);
  }

  // 6. Page actions: Void refuses cross-origin posts too; same-origin works.
  response = await owner.app("POST", "/?save", {
    body: { note: "hi" },
    headers: { origin: "https://evil.example.com" },
  });
  check(response.status === 403, "cross-origin page action is refused", `got ${response.status}`);
  response = await owner.app("POST", "/?save", {
    body: { note: "hi" },
    headers: { origin: appOrigin },
  });
  const saved = await pageData(response);
  check(
    response.status === 200 && Object.keys((saved.errors as object | undefined) ?? {}).length === 0,
    "same-origin page action is accepted",
    `got ${response.status} ${JSON.stringify(saved.errors)}`,
  );

  // 7. Explicit credentials win and do not fall through to the cookie.
  response = await owner.app("GET", "/api/whoami", { headers: { authorization: "Bearer junk" } });
  await expectError(response, 401, "invalid_credential", "a bad Bearer token beats the cookie");
  response = await owner.app("GET", "/api/whoami", {
    headers: { authorization: "Bearer bnc_junk" },
  });
  await expectError(response, 401, "invalid_credential", "a bad API key beats the cookie");

  // 8. A member can read but not write.
  const memberEmail = `member-m2-${runId}@example.com`;
  await owner.auth("POST", "/account?invite", {
    organizationId: org.id,
    email: memberEmail,
    role: "member",
  });
  const invitesResponse = await owner.auth(
    "GET",
    `/api/auth/organization/list-invitations?organizationId=${org.id}`,
  );
  const invites = (await invitesResponse.json()) as { id: string; email: string }[];
  const invitationId = invites.find((i) => i.email === memberEmail)?.id;
  check(invitationId !== undefined, "owner invites a member");
  if (invitationId === undefined) return;
  const member = new Client();
  response = await member.auth("POST", "/sign-up", {
    name: "Member",
    email: memberEmail,
    password: "member-password",
    invitationId,
  });
  check(response.status === 303, "member signs up with the link", `got ${response.status}`);
  await member.auth("POST", "/account?accept", { invitationId });
  await member.betterAuth("/api/auth/organization/set-active", { organizationId: org.id });
  const memberMe = await member.whoami();
  check(
    memberMe.status === 200 &&
      memberMe.principal?.name === "Member" &&
      memberMe.principal.permissions.includes("demo:read") &&
      !memberMe.principal.permissions.includes("demo:write"),
    "demo-app sees the member with read only",
    `got ${memberMe.status} ${JSON.stringify(memberMe.principal)}`,
  );
  response = await member.app("POST", "/api/notes", { body: {}, headers: { origin: appOrigin } });
  await expectError(response, 403, "forbidden", "member write is forbidden");

  // 9. Signing out on the auth server ends access on demo-app at once.
  // The old cookie is replayed after sign-out, as a stolen or stale copy would be.
  const oldCookie = member.cookieHeader();
  response = await member.auth("POST", "/account?signOut", {});
  check(response.status === 303, "member signs out on the auth server");
  response = await fetch(new URL("/api/whoami", appUrl), { headers: { cookie: oldCookie } });
  await expectError(response, 401, "invalid_credential", "demo-app refuses the signed-out session");
}

await main();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;

export {};
