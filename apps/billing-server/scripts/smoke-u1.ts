// U1 smoke test: a mock app reserves, commits and is refused at its cap, using a machine
// token and the kit's usage client.
//
//   pnpm --filter auth-server dev                                   (terminal 1)
//   node apps/billing-server/scripts/smoke-u1.ts --print-operator-id  (once, see below)
//   pnpm --filter billing-server dev                                (terminal 2)
//   node apps/billing-server/scripts/smoke-u1.ts                    (terminal 3)
//
// The auth server needs the billing server's origin in AUTH_OAUTH_RESOURCES. The billing
// server needs BILLING_OPERATOR_IDS set to the id that `--print-operator-id` prints, which
// is the bootstrap administrator's (it creates that account if needed).
//
// Settings (environment variables):
//   AUTH_URL, BILLING_URL, BOOTSTRAP_EMAIL, BOOTSTRAP_PASSWORD, SETUP_TOKEN
//
// It creates real accounts, an organization and OAuth clients, so point it only at local
// or test servers. Secrets and tokens are never printed.

import { createUsageClient } from "@kiffcollective/bouncer-kit/usage";

import { pageData } from "./page-data.ts";

const authUrl = process.env.AUTH_URL ?? "http://localhost:5180";
const billingUrl = process.env.BILLING_URL ?? "http://localhost:5183";
const bootstrapEmail = process.env.BOOTSTRAP_EMAIL ?? "owner@example.com";
const bootstrapPassword = process.env.BOOTSTRAP_PASSWORD ?? "smoke-test-password";
const setupToken = process.env.SETUP_TOKEN;
const billingOrigin = new URL(billingUrl).origin;
const runId = Date.now().toString(36);

/** A browser stand-in. Cookies on localhost reach both servers, whatever the port. */
class Browser {
  private readonly cookies = new Map<string, string>();

  async request(
    method: string,
    url: URL,
    body?: unknown,
    origin: string = url.origin,
  ): Promise<Response> {
    const headers = new Headers({ accept: "text/html" });
    if (this.cookies.size > 0) {
      headers.set(
        "cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    }
    if (body !== undefined) headers.set("content-type", "application/json");
    if (method !== "GET") headers.set("origin", origin);
    const response = await fetch(url, {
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

  auth(method: string, path: string, body?: unknown): Promise<Response> {
    return this.request(method, new URL(path, authUrl), body);
  }

  billing(method: string, path: string, body?: unknown, origin?: string): Promise<Response> {
    return this.request(method, new URL(path, billingUrl), body, origin);
  }
}

let failures = 0;

function check(ok: boolean, label: string, detail: unknown = ""): void {
  const more = ok || detail === "" ? "" : `: ${JSON.stringify(detail)}`;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${more}`);
  if (!ok) failures++;
}

async function signIn(admin: Browser): Promise<string | null> {
  let response = await admin.auth("POST", "/login", {
    email: bootstrapEmail,
    password: bootstrapPassword,
  });
  if (response.status !== 303 && setupToken !== undefined) {
    response = await admin.auth("POST", "/sign-up", {
      name: "Owner",
      email: bootstrapEmail,
      password: bootstrapPassword,
      setupToken,
    });
  }
  if (response.status !== 303) return null;
  const session = (await (await admin.auth("GET", "/api/auth/get-session")).json()) as {
    user: { id: string };
  };
  return session.user.id;
}

/** An admin creates a machine client and gets it a token for the billing server. */
async function machineClient(
  admin: Browser,
  scope: string,
): Promise<{ clientId: string; token: string }> {
  const created = await admin.auth("POST", "/api/clients", {
    kind: "machine",
    name: `smoke-${scope.replace(":", "-")}-${runId}`,
    redirectUris: [],
    resources: [billingOrigin],
    scopes: [scope],
    firstParty: false,
  });
  const client = (await created.json()) as { clientId?: string; clientSecret?: string };
  if (client.clientId === undefined || client.clientSecret === undefined)
    return { clientId: "", token: "" };
  const basic = Buffer.from(
    `${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret)}`,
  ).toString("base64");
  const response = await fetch(new URL("/api/auth/oauth2/token", authUrl), {
    method: "POST",
    headers: {
      authorization: `Basic ${basic}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      resource: billingOrigin,
    }).toString(),
  });
  const body = (await response.json()) as { access_token?: string };
  return { clientId: client.clientId, token: body.access_token ?? "" };
}

/** A page action's field errors. A failed action answers 200 (TECH_STACK trap 14). */
async function actionErrors(response: Response): Promise<string[]> {
  const errors = (await pageData(response)).errors;
  return typeof errors === "object" && errors !== null ? Object.keys(errors) : [];
}

async function main(): Promise<void> {
  const admin = new Browser();
  const userId = await signIn(admin);
  if (process.argv.includes("--print-operator-id")) {
    if (userId === null) process.exitCode = 1;
    else console.log(userId);
    return;
  }
  check(userId !== null, "administrator signs in");
  if (userId === null) return;

  await admin.auth("POST", "/account?createOrganization", {
    name: `Smoke U1 ${runId}`,
    slug: `smoke-u1-${runId}`,
  });
  const orgs = (await (await admin.auth("GET", "/api/auth/organization/list")).json()) as {
    id: string;
    slug: string;
  }[];
  const orgId = orgs.find((o) => o.slug === `smoke-u1-${runId}`)?.id;
  if (orgId === undefined) return check(false, "administrator creates an organization");
  await admin.auth("POST", "/api/auth/organization/set-active", { organizationId: orgId });

  const { clientId, token } = await machineClient(admin, "usage:write");
  check(token !== "", "the mock app gets a machine token with usage:write");
  const usage = createUsageClient({ url: billingUrl, token: () => token });

  // A client may use nothing until the operator says which app it belongs to.
  const unknown = await usage.check(orgId, "demo.credits", 1);
  check(unknown.reason === "billing_unavailable", "an unregistered client gets nothing", unknown);
  const registered = await actionErrors(
    await admin.billing("POST", "/?register", { clientId, app: "demo" }),
  );
  check(registered.length === 0, "the operator registers the client to the demo app", registered);
  const foreign = await fetch(new URL("/v1/check", billingUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ orgId, meter: "other.credits", amount: 1 }),
  });
  check(foreign.status === 403, "it cannot touch another app's meter", foreign.status);

  // Before a plan is assigned nothing is allowed.
  const early = await usage.reserve(orgId, "demo.credits", 1, { key: `early-${runId}` });
  check(!early.allowed && early.reason === "no_plan", "no plan, no credits", early);

  // Only the operator, from the server's own origin, may assign a plan.
  const plan = { orgId, planId: "free", status: "active" };
  const anonymous = await new Browser().billing("POST", "/?assign", plan);
  check((await actionErrors(anonymous)).includes("form"), "a stranger cannot assign a plan");
  const forged = await admin.billing("POST", "/?assign", plan, "https://evil.example");
  const stillNone = await usage.check(orgId, "demo.credits", 1);
  check(!stillNone.allowed, "a cross-origin post assigns nothing", forged.status);
  const assigned = await admin.billing("POST", "/?assign", plan);
  const assignErrors = await actionErrors(assigned);
  check(assignErrors.length === 0, "the operator assigns the free plan", assignErrors);

  const first = await usage.reserve(orgId, "demo.credits", 60, { key: `job-${runId}` });
  check(first.allowed && first.remaining === 40, "reserves 60 of 100 credits", first);
  if (!first.allowed) return;
  const again = await usage.reserve(orgId, "demo.credits", 60, { key: `job-${runId}` });
  check(
    again.allowed && again.reservationId === first.reservationId && again.remaining === 40,
    "the same key again changes nothing",
    again,
  );
  const committed = await usage.commit(first.reservationId, 55);
  check(committed.ok && committed.committed === 55, "commits the 55 used", committed);
  check((await usage.commit(first.reservationId, 55)).ok, "a repeated commit is accepted");
  const left = await usage.check(orgId, "demo.credits", 45);
  check(left.allowed && left.remaining === 45, "45 credits are left", left);
  const over = await usage.reserve(orgId, "demo.credits", 46, { key: `big-${runId}` });
  check(!over.allowed && over.reason === "insufficient_credits", "is refused at its cap", over);

  const held = await usage.reserve(orgId, "demo.credits", 45, { key: `held-${runId}` });
  check(held.allowed, "reserves the rest", held);
  if (held.allowed) {
    check((await usage.release(held.reservationId)).ok, "releases it");
    const after = await usage.check(orgId, "demo.credits", 45);
    check(after.remaining === 45, "the released credits are back", after);
  }

  const event = { id: `delivery-${runId}`, orgId, meter: "demo.exports", value: 3 };
  const recorded = await usage.record([event]);
  const repeated = await usage.record([event]);
  check(recorded.ok && recorded.inserted === 1, "records an event", recorded);
  check(repeated.ok && repeated.duplicates === 1, "counts it once", repeated);
  const capped = await usage.reserve(orgId, "demo.exports", 1, { key: `export-${runId}` });
  check(!capped.allowed && capped.reason === "quota_exceeded", "the counter is at its cap", capped);

  const gauge = await usage.setGauge(orgId, "demo.storage_bytes", 999_999, {
    key: `scan-${runId}`,
  });
  const full = await usage.check(orgId, "demo.storage_bytes", 2);
  check(gauge.ok && !full.allowed && full.remaining === 1, "a gauge level limits writes", full);

  const read = await fetch(new URL(`/v1/subjects/${orgId}/allowances`, billingUrl), {
    headers: { authorization: `Bearer ${token}` },
  });
  const seen = (await read.json()) as { allowances?: { meter: string }[] };
  check(
    seen.allowances?.every((a) => a.meter.startsWith("demo.")) === true,
    "the client reads its own meters",
    read.status,
  );

  // Who may call what.
  const noToken = await fetch(new URL("/v1/check", billingUrl), { method: "POST", body: "{}" });
  check(noToken.status === 401, "a call with no credential is 401", noToken.status);
  const wrong = (await machineClient(admin, "demo:read")).token;
  const forbidden = await fetch(new URL("/v1/check", billingUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${wrong}` },
    body: "{}",
  });
  check(forbidden.status === 403, "a token without usage:write is 403", forbidden.status);
  const session = await admin.billing("POST", "/v1/check", {
    orgId,
    meter: "demo.credits",
    amount: 1,
  });
  check(session.status === 403, "an owner's session cannot write usage", session.status);

  const mine = await admin.billing("GET", `/v1/subjects/${orgId}/allowances`);
  check(mine.status === 200, "an owner reads their organization's allowances", mine.status);
  const other = await admin.billing("GET", "/v1/subjects/someone-else/allowances");
  check(other.status === 403, "and no other organization's", other.status);
  const hook = await fetch(new URL("/v1/webhooks/manual", billingUrl), { method: "POST" });
  check(hook.status === 404, "the manual provider takes no webhooks", hook.status);

  await admin.billing("POST", "/?unregister", { clientId });
  const cut = await usage.setGauge(orgId, "demo.storage_bytes", 1, { key: `cut-${runId}` });
  check(!cut.ok && cut.error === "forbidden", "a removed client is cut off at once", cut);

  const page = await pageData(await admin.billing("GET", `/?org=${orgId}`));
  const props = (page.props ?? page) as { operator?: boolean; audit?: { orgId: string }[] };
  check(
    props.operator === true && props.audit?.some((a) => a.orgId === orgId) === true,
    "the operator page shows the audit entry",
  );
}

await main();
if (!process.argv.includes("--print-operator-id")) {
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
}
if (failures > 0) process.exitCode = 1;
