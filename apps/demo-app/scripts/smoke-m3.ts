// M3 smoke test: API keys, created on the auth server and used against demo-app.
//
//   pnpm --filter auth-server dev                       (terminal 1)
//   pnpm --filter demo-app dev                          (terminal 2)
//   node apps/demo-app/scripts/smoke-m3.ts              (terminal 3)
//
// Settings (environment variables), as in smoke-m2.ts:
//   AUTH_URL, APP_URL, BOOTSTRAP_EMAIL, BOOTSTRAP_PASSWORD, SETUP_TOKEN
//
// It creates real accounts, an organization and keys, so point it only at local or test
// servers. Keys are never printed.

import { pageData } from "./page-data.ts";

const authUrl = process.env.AUTH_URL ?? "http://localhost:5180";
const appUrl = process.env.APP_URL ?? "http://localhost:5181";
const bootstrapEmail = process.env.BOOTSTRAP_EMAIL ?? "owner@example.com";
const bootstrapPassword = process.env.BOOTSTRAP_PASSWORD ?? "smoke-test-password";
const setupToken = process.env.SETUP_TOKEN;
const runId = Date.now().toString(36);
const authOrigin = new URL(authUrl).origin;
const appOrigin = new URL(appUrl).origin;

interface Principal {
  id: string;
  name: string | null;
  kind: string;
  credentialKind: string;
  ownerUserId: string | null;
  orgId: string | null;
  roles: string[];
  permissions: string[];
}

/** A browser stand-in for the auth server: keeps its cookies. */
class Browser {
  private readonly cookies = new Map<string, string>();

  async request(
    method: string,
    path: string,
    options: { body?: unknown; origin?: boolean } = {},
  ): Promise<Response> {
    const headers = new Headers();
    if (this.cookies.size > 0) {
      headers.set(
        "cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    if (options.body !== undefined) headers.set("content-type", "application/json");
    // Browsers send Origin on every POST; Better Auth and Void need it.
    if (options.origin ?? method !== "GET") headers.set("origin", authOrigin);
    const response = await fetch(new URL(path, authUrl), {
      method,
      headers,
      body: options.body === undefined ? null : JSON.stringify(options.body),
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

  /** Creates a key through the keys page's route. */
  async createKey(input: {
    owner: "user" | "org";
    organizationId: string;
    name: string;
    permissions: string[];
  }): Promise<{ status: number; key: string | null; id: string | null; errors: object }> {
    const response = await this.request("POST", "/api/keys", {
      body: { ...input, expiresInDays: 30 },
    });
    const body = (await response.json().catch(() => ({}))) as {
      key?: string;
      id?: string;
      errors?: object;
    };
    return {
      status: response.status,
      key: body.key ?? null,
      id: body.id ?? null,
      errors: body.errors ?? {},
    };
  }
}

let failures = 0;

function check(ok: boolean, label: string, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === "" ? "" : `: ${detail}`}`);
  if (!ok) failures++;
}

/** A script using a key: no cookies, only the Authorization header. */
async function withKey(
  key: string,
  method: string,
  path: string,
  extra: Record<string, string> = {},
): Promise<{ status: number; body: { principal?: Principal; error?: string } }> {
  const response = await fetch(new URL(path, appUrl), {
    method,
    headers: { authorization: `Bearer ${key}`, ...extra },
    body: method === "GET" ? null : "{}",
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as never };
}

async function signUpInvited(
  owner: Browser,
  orgId: string,
  role: "member" | "admin",
  label: string,
): Promise<{ browser: Browser; userId: string }> {
  const email = `${label}-m3-${runId}@example.com`;
  await owner.request("POST", "/account?invite", { body: { organizationId: orgId, email, role } });
  const invites = await owner.json<{ id: string; email: string }[]>(
    `/api/auth/organization/list-invitations?organizationId=${orgId}`,
  );
  const invitationId = invites.find((i) => i.email === email)?.id ?? "";
  const browser = new Browser();
  await browser.request("POST", "/sign-up", {
    body: { name: label, email, password: `${label}-password`, invitationId },
  });
  await browser.request("POST", "/account?accept", { body: { invitationId } });
  await browser.request("POST", "/api/auth/organization/set-active", {
    body: { organizationId: orgId },
  });
  const session = await browser.json<{ user?: { id: string } } | null>("/api/auth/get-session");
  return { browser, userId: session?.user?.id ?? "" };
}

async function main(): Promise<void> {
  // 1. The owner signs in and makes a fresh organization.
  const owner = new Browser();
  let response = await owner.request("POST", "/login", {
    body: { email: bootstrapEmail, password: bootstrapPassword },
  });
  if (response.status !== 303 && setupToken !== undefined) {
    response = await owner.request("POST", "/sign-up", {
      body: { name: "Owner", email: bootstrapEmail, password: bootstrapPassword, setupToken },
    });
  }
  check(response.status === 303, "owner signs in", `got ${response.status}`);
  if (response.status !== 303) return;
  await owner.request("POST", "/account?createOrganization", {
    body: { name: `Smoke M3 ${runId}`, slug: `smoke-m3-${runId}` },
  });
  const orgs = await owner.json<{ id: string; slug: string }[]>("/api/auth/organization/list");
  const org = orgs.find((o) => o.slug === `smoke-m3-${runId}`);
  check(org !== undefined, "owner creates an organization");
  if (org === undefined) return;
  const ownerSession = await owner.json<{ user: { id: string } }>("/api/auth/get-session");

  // 2. Better Auth's own key endpoints are switched off; only the keys page creates keys.
  response = await owner.request("POST", "/api/auth/api-key/create", { body: { name: "x" } });
  check(
    response.status === 404,
    "Better Auth's key endpoint is disabled",
    `got ${response.status}`,
  );
  response = await fetch(new URL("/api/keys", authUrl), {
    method: "POST",
    headers: { "content-type": "application/json", origin: appOrigin },
    body: "{}",
  });
  check(response.status === 403, "cross-origin key creation is refused", `got ${response.status}`);

  // 3. The owner's own key works against demo-app with no cookies at all.
  const ownerKey = await owner.createKey({
    owner: "user",
    organizationId: org.id,
    name: "owner-ci",
    permissions: ["demo:read", "demo:write"],
  });
  check(
    ownerKey.status === 201 && ownerKey.key?.startsWith("bnc_") === true,
    "owner creates a key starting bnc_",
    `got ${ownerKey.status} ${JSON.stringify(ownerKey.errors)}`,
  );
  if (ownerKey.key === null || ownerKey.id === null) return;
  let result = await withKey(ownerKey.key, "GET", "/api/whoami");
  check(
    result.status === 200 &&
      result.body.principal?.kind === "apiKey" &&
      result.body.principal.id === ownerSession.user.id &&
      result.body.principal.ownerUserId === ownerSession.user.id &&
      result.body.principal.orgId === org.id &&
      result.body.principal.permissions.includes("demo:write"),
    "demo-app sees the owner's key as the owner",
    `got ${result.status} ${JSON.stringify(result.body)}`,
  );
  result = await withKey(ownerKey.key, "POST", "/api/notes", { origin: "https://evil.example" });
  check(result.status === 200, "a key write needs no Origin check", `got ${result.status}`);
  response = await fetch(new URL("/api/whoami", appUrl), {
    headers: { "x-api-key": ownerKey.key },
  });
  check(response.status === 401, "x-api-key is not read (D16)", `got ${response.status}`);
  result = await withKey("bnc_not-a-real-key", "GET", "/api/whoami");
  check(
    result.status === 401 && result.body.error === "invalid_credential",
    "an unknown key is refused",
  );

  // 4. A user key never exceeds its owner's current role.
  const admin = await signUpInvited(owner, org.id, "admin", "admin");
  const adminKey = await admin.browser.createKey({
    owner: "user",
    organizationId: org.id,
    name: "admin-ci",
    permissions: ["demo:read", "demo:write"],
  });
  check(adminKey.status === 201, "admin creates a write key", `got ${adminKey.status}`);
  const full = await owner.json<{ members: { id: string; userId: string }[] }>(
    `/api/auth/organization/get-full-organization?organizationId=${org.id}`,
  );
  const adminMember = full.members.find((m) => m.userId === admin.userId);
  response = await owner.request("POST", "/api/auth/organization/update-member-role", {
    body: { memberId: adminMember?.id, role: "member", organizationId: org.id },
  });
  check(response.status === 200, "owner demotes the admin to member", `got ${response.status}`);
  if (adminKey.key !== null) {
    result = await withKey(adminKey.key, "GET", "/api/whoami");
    check(
      result.status === 200 &&
        result.body.principal?.permissions.join() === "demo:read" &&
        result.body.principal.name === "admin",
      "the demoted user's key narrows to read at once",
      JSON.stringify(result.body.principal),
    );
    result = await withKey(adminKey.key, "POST", "/api/notes");
    check(result.status === 403, "the demoted user's key can no longer write");
  }
  const tooMuch = await admin.browser.createKey({
    owner: "user",
    organizationId: org.id,
    name: "too-much",
    permissions: ["demo:write"],
  });
  check(
    tooMuch.status === 400 && "permissions" in tooMuch.errors,
    "a member cannot create a key with more than their role",
  );
  const prototype = await admin.browser.createKey({
    owner: "user",
    organizationId: org.id,
    name: "prototype",
    permissions: ["constructor:read"],
  });
  check(
    prototype.status === 400 && "permissions" in prototype.errors,
    "a prototype-key resource name is a form error, not a crash",
    `got ${prototype.status}`,
  );
  const memberOrgKey = await admin.browser.createKey({
    owner: "org",
    organizationId: org.id,
    name: "not-allowed",
    permissions: ["demo:read"],
  });
  check(
    memberOrgKey.status === 400 && "owner" in memberOrgKey.errors,
    "a member cannot create an organization key",
  );

  // 5. An organization key acts for the organization, with no person behind it.
  const orgKey = await owner.createKey({
    owner: "org",
    organizationId: org.id,
    name: "org-ci",
    permissions: ["demo:read"],
  });
  check(orgKey.status === 201, "owner creates an organization key", `got ${orgKey.status}`);
  if (orgKey.key !== null && orgKey.id !== null) {
    result = await withKey(orgKey.key, "GET", "/api/whoami");
    const p = result.body.principal;
    check(
      result.status === 200 &&
        p?.id === orgKey.id &&
        p.ownerUserId === null &&
        p.name === null &&
        p.orgId === org.id &&
        p.permissions.join() === "demo:read",
      "demo-app sees the organization key",
      JSON.stringify(p),
    );
    response = await admin.browser.request("POST", "/keys?revoke", { body: { keyId: orgKey.id } });
    const refused = await pageData(response);
    check(
      "keyId" in ((refused.errors as object | undefined) ?? {}),
      "a member cannot revoke an organization key",
    );
  }

  // 6. The keys page lists keys without ever showing them in full.
  response = await owner.request("GET", "/keys");
  const html = await response.clone().text();
  const page = (await pageData(response)).props as
    | { userKeys: { id: string }[]; orgKeys: { id: string }[]; activity: { action: string }[] }
    | undefined;
  check(
    page?.userKeys.some((k) => k.id === ownerKey.id) === true &&
      page.orgKeys.some((k) => k.id === orgKey.id),
    "keys page lists the owner's and organization's keys",
  );
  check(!html.includes(ownerKey.key), "keys page never contains a full key");

  // 7. Revoking a key ends it at once, and the audit trail records it.
  response = await owner.request("POST", "/keys?revoke", { body: { keyId: ownerKey.id } });
  check(response.status === 200, "owner revokes their key", `got ${response.status}`);
  result = await withKey(ownerKey.key, "GET", "/api/whoami");
  check(
    result.status === 401 && result.body.error === "invalid_credential",
    "the revoked key is refused",
    `got ${result.status}`,
  );
  const after = (await pageData(await owner.request("GET", "/keys"))).props as
    | { activity: { action: string; targetId: string }[] }
    | undefined;
  const actions = (after?.activity ?? [])
    .filter((e) => e.targetId === ownerKey.id)
    .map((e) => e.action);
  check(
    actions.includes("api_key.create") && actions.includes("api_key.revoke"),
    "the audit trail records create and revoke",
    JSON.stringify(actions),
  );
}

await main();
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;

export {};
