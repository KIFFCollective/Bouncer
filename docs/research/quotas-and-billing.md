# Quotas, credits and usage billing for Bouncer apps

Status: research, 2026-12-09. The operator accepted the design and the limit kinds on
2026-12-09 as planning only (SPEC section 18, D29 to D39, `docs/roadmap/usage.md`).
**No payment provider is selected.** The plan is provider agnostic: a manual adapter
comes first, and the real provider is a later, open decision. Polar, Stripe and the
others below are candidates, not choices. Nothing was built or signed up for. Facts were
read from official pages on 2026-12-09 unless marked **UNVERIFIED**. Tax and legal
points are open items for later, never conclusions.

## 1. Summary

- **Bouncer should own the allowances and the usage ledger; a payment provider should
  only own money.** Apps ask Bouncer "may this org use 600 more units?" and Bouncer
  answers from its own data, without calling the provider. The provider (not yet chosen)
  sells plans and credit packs and sends webhooks. Bouncer turns those webhooks into
  allowances. This keeps apps working when the provider is down, and lets us swap or add
  providers.
- **Three different things hide under "quota":** hard limits (a level you may not pass:
  repos, stored bytes), prepaid credits (a balance that goes down: sandbox seconds), and
  metered billing (count now, charge later: posts sent). They need different checks.
  The design handles all three with one ledger.
- **Recommended shape:** a new template app in this repo, `apps/billing-server` (name
  open), beside `auth-server`. It is a kit consumer like any other app: apps call it
  with a Bouncer machine token. It keeps allowances, reservations and a usage ledger in
  its own D1. One adapter per provider. A small client in `kit` (no new dependency)
  gives apps `check`, `reserve`, `commit` and `record`.
- **No provider is selected (operator, 2026-12-09).** The first adapter is `manual`:
  the operator assigns plans by hand and no money moves. Candidates for the first real
  adapter, compared in section 3: Polar (merchant of record, so it is the legal seller
  and handles VAT; pays out to the UK; meters and credits; Apache-2.0; 5% + 50¢ per
  transaction on its free plan for new organisations, plus 1.5% for non-US cards), Stripe
  Billing (lower fees, but not a merchant of record, so VAT would be ours), Stripe
  Managed Payments (merchant of record, usage support unconfirmed), Paddle, Creem, Dodo
  Payments and Commet. Whichever is chosen is reached through an adapter in the billing
  server, not a Better Auth plugin in the auth server (D33).
- **Order of value:** Paparazzi credits first (it already records sandbox seconds and
  has real per-job cost), then Hoard storage quotas (needs Hoard to adopt the Bouncer kit
  first), then Postarella only if it ever becomes a hosted multi-tenant service, which
  its own spec rules out today.
- **No existing Bouncer decision has to change** for stages 0 to 2. Section 10 lists the
  decisions with the operator's answers.

## 2. What we have today

Bouncer (`docs/SPEC.md`, `docs/DECISIONS.md`):

- One auth server mints sessions, `bnc_` API keys and OAuth JWTs. Apps turn any of them
  into a `Principal` with `kit.verify()` and ask `can()`.
- A principal acts in one organization (`orgId`). Sessions act for the active
  organization; user keys act in the organization chosen at creation; org keys belong to
  the organization (SPEC 10). That makes the organization the natural thing that pays.
- `entitlements` is already used: it is the RFC 9068 claim that carries role
  permissions in user tokens (SPEC 10, DECISIONS 2026-11-13). Plan features must use
  another word, or the two will be confused.
- Rules that shape this design: apps never read auth's database (D4); `core` has no
  dependencies and `kit` only `jose` (D9); nothing imports `auth-server`; outside
  parties never grant roles or entitlements (D17); the auth server is a template (D2);
  MIT for everything (D13); `Principal` stays minimal (SPEC 10, D25).
- Machine tokens (`client_credentials`) with admin-assigned scopes exist (M4). They are
  the right credential for app to billing-server calls.
- Void has a `UsageLimit` error in `void/limits`, but it is for Void's own platform
  limits (AI, sandboxes), not app quotas. Its pattern (a structured 429 when uncaught) is
  worth copying.

The three apps (read-only):

| App | What it is today | What it would meter | Where in its code | Uses Bouncer? |
| --- | --- | --- | --- | --- |
| Hoard | Git plus LFS proxy for a small trusted team. Git to Cloudflare Artifacts, LFS bytes to R2 under `<namespace>/<repo>/<oid>`. No D1. Per-repo Artifacts tokens. Billing listed as a non-goal (SPEC 2) | Stored LFS bytes per namespace (a level), repos per namespace, maybe Artifacts storage | LFS batch handler (sizes are known before presigning), fork copy, GC sweep (frees bytes) | Not yet. Its MCP plan says per-person identity and OAuth come later from the Bouncer kit |
| Paparazzi | Texture conversion. Jobs run in a Void Sandbox (`standard-4`), driven by a queue consumer. D1 already | Sandbox seconds per job (already planned for M2), concurrent jobs per key, retention per plan | `POST /api/jobs` and MCP `submit_job`; the queue consumer (claim, run, record); `server/services/cost.ts` already estimates encode time | Not yet. Its spec plans its own Better Auth plus API keys. Pricing is its M3, "not designed yet" |
| Postarella | Single-owner, self-hosted cross-poster. "Teams, roles, billing, or a hosted offering" are v1 non-goals | Deliveries per network (X charges per post), media bytes | `schedule_post`, the dispatch cron (a delivery reaching `sent`) | No. Its own Better Auth `mcp()`, one owner |

So only Paparazzi has a near-term need. Hoard needs the kit first. Postarella would need
its own decision to become hosted before usage billing means anything.

## 3. Providers compared

MoR means merchant of record: the provider is the legal seller to the customer and
collects and pays sales tax and VAT. Without one, we register and file ourselves (with
help from a tax tool). Whether we need MoR is a tax question to confirm (section 8).

| Option | MoR? | Fees (headline) | Usage / credits | Better Auth plugin | Licence | Status (2026-12) |
| --- | --- | --- | --- | --- | --- | --- |
| [Polar](https://polar.sh/docs/fees) | Yes ([MoR page](https://polar.sh/docs/merchant-of-record/introduction)) | Starter 5% + 50¢; paid plans $20 to $400 a month lower it to 3.8% + 40¢ down to 3.4% + 30¢. +1.5% non-US cards. $15 per dispute. Fees on the tax-inclusive total. Orgs made before 2026-05-27 keep 4% + 40¢ + 0.5% on subscriptions | Event ingest with `external_id` dedupe; meters (count, sum, avg, min, max); metered prices billed in arrears; Meter Credits benefit; Polar does **not** block usage at zero ([credits](https://polar.sh/docs/features/usage-based-billing/credits)) | `@polar-sh/better-auth`, by Polar: checkout, portal, webhooks. Org support is `referenceId` plus an experimental org sync ([docs](https://polar.sh/docs/integrate/sdk/adapters/better-auth.md)) | Apache-2.0, external contributions closed ([repo](https://github.com/polarsource/polar)) | Active |
| [Stripe Billing](https://stripe.com/gb/pricing) | No | UK cards 1.5% + 20p; Billing 0.7% of volume; [Stripe Tax](https://stripe.com/tax/pricing) 0.5% per transaction where registered | Meters API, `identifier` dedupe, 35-day backdating, 1000 calls/s ([docs](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api)); credit grants for metered prices; Entitlements API. Stripe now points new usage setups at Metronome | `@better-auth/stripe` (official): subscriptions, orgs, per-plan `limits` object that the app must enforce itself, no metering documented ([docs](https://better-auth.com/docs/plugins/stripe)) | Proprietary service | Active |
| [Stripe Managed Payments](https://docs.stripe.com/payments/managed-payments) | Yes | 3.5% per transaction (UK page); whether it stacks with card or Billing fees is **UNVERIFIED** | Subscriptions through Checkout only; usage billing not mentioned (**UNVERIFIED**) | Same Stripe plugin, **UNVERIFIED** that it works with Managed Payments | Proprietary | GB is an eligible location, by review ([eligibility](https://docs.stripe.com/payments/managed-payments/eligibility.md)) |
| [Paddle](https://www.paddle.com/pricing) | Yes | 5% + 50¢ | Usage billing in early access only: sum only, one event per call, does not block usage, overage not billed during beta ([docs](https://developer.paddle.com/build/usage-based-billing)) | None found | Proprietary | Active |
| [Lemon Squeezy](https://www.lemonsqueezy.com/blog/saying-goodbye-to-lemon-squeezy) | Yes | 5% + 50¢ | Usage records API | None | Proprietary | **Closed to new sign-ups, shuts down 2027-03-31**, moving to Stripe Managed Payments. Not an option |
| [Creem](https://www.creem.io/pricing) | Yes (its claim) | 3.9% + 40¢ | "Usage-based billing" and meters on its pricing page only | `@creem_io/better-auth`, no metering documented | Proprietary | Active |
| [Dodo Payments](https://dodopayments.com/pricing) | Yes (its claim) | 4% + 40¢, +1.5% international, +0.5% subscriptions and usage | Metered billing listed | `@dodopayments/better-auth`, no metering documented | Proprietary | Active |
| [Commet](https://better-auth.com/docs/plugins/commet) | Yes (its claim, **UNVERIFIED**) | Not checked | Usage sub-plugin with idempotency key, feature checks | `@commet/better-auth`, customer id = user id | Not checked | Launched 2026-01; young |
| [Autumn](https://docs.useautumn.com) | No (on your Stripe account) | Free to 25K/month billing volume, Pro $375/month; Stripe fees on top | `check` / `track` with `idempotency_key` (24 h) and a `lock` option; fail-open by default | `autumn-js/better-auth` was **deprecated 2026-10-30 and removed in autumn-js 1.6** per [Autumn's changelog](https://docs.useautumn.com/changelog/changelog.md); Better Auth's page still lists it | Claims open source; repo page returned 404, licence **UNVERIFIED** | Active |
| [OpenMeter](https://github.com/openmeterio/openmeter) | No | Hosted: contact sales | CloudEvents ingest with dedupe; entitlements with grants | None | Apache-2.0 | Now "Konnect Metering & Billing" at Kong; releases still beta. Self-host needs servers we do not run on Cloudflare |
| [Lago](https://github.com/getlago/lago) | No | Hosted: 0.7% after first $100K; self-host free | Events idempotent by `transaction_id`; wallets, credits, entitlements; Stripe, Adyen, GoCardless | None | **AGPL-3.0** | Very active. Self-host needs Postgres and servers, not Workers |
| [better-auth-usage](https://gh.r-mj.com/EggerMarc/better-auth-usage) (community) | n/a | n/a | Features, usage, per-plan limits | Is one | Not checked | Author says work in progress. Not suitable |

What this means:

- **Only MoR providers take VAT off our hands.** Of the live ones, Polar has the most
  complete usage model and an open licence. Paddle's usage billing is still beta. Lemon
  Squeezy is closing.
- **No provider enforces limits for us at the moment of use.** Polar and Paddle say so
  directly; Stripe's plugin hands back a `limits` object for the app to check; Autumn
  fails open. Enforcement has to live with us whatever we pick. That is the main reason
  Bouncer should own the ledger.
- **Self-hosted metering (Lago, OpenMeter) does not fit the stack.** Both need servers
  and databases outside Cloudflare. Lago's AGPL is fine for a separate service but not
  for code bundled into apps (D13).
- **Better Auth billing plugins are all user-first and checkout-first.** None does
  metering inside Better Auth, and third-party plugins do not follow Better Auth's exact
  version (D8 lockstep). See decision 4.

## 4. Counting on Cloudflare

| Tool | Exact? | Fits | Cost (paid plan) | Source |
| --- | --- | --- | --- | --- |
| D1 | Yes. One database runs one query at a time, so a conditional `UPDATE ... WHERE balance >= ?` is atomic | Ledger, allowances, reservations, outbox. Throughput is roughly 1 / query time (1 ms queries give about 1000/s per database) | 50M rows written a month included, then $1 per million; reads nearly free; 10 GB per database | [pricing](https://developers.cloudflare.com/d1/platform/pricing/), [limits](https://developers.cloudflare.com/d1/platform/limits/) |
| Durable Objects (SQLite) | Yes, one object is single-threaded | A hot counter per org if D1 contention ever shows up. Soft limit about 1000 requests/s per object | $0.15 per million requests, rows like D1, $0.20 per GB-month | [pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [limits](https://developers.cloudflare.com/durable-objects/platform/limits/) |
| Queues | Redelivers on retry, so consumers must be idempotent. At-least-once wording **UNVERIFIED** on the page read | Delivering usage to the provider, off the request path | $0.40 per million operations, about 3 per message | [pricing](https://developers.cloudflare.com/queues/platform/pricing/) |
| Analytics Engine | **No.** Sampled; counts are estimates (`sum(_sample_interval)`) | Dashboards and trends only, never billing | Priced at $0.25 per million points but not billed yet | [sampling](https://developers.cloudflare.com/analytics/analytics-engine/sampling/) |
| Rate limiting binding | **No.** Per location, eventually consistent, 10 or 60 s windows | Abuse brakes (requests per minute), not quotas | Not listed | [docs](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) |
| Workers KV | **No.** Eventually consistent, up to 60 s or more | Caching allowances read-mostly, nothing that counts | Not checked | [how KV works](https://developers.cloudflare.com/kv/concepts/how-kv-works/) |

Recommendation: **D1 for everything that must be exact**, with plain conditional
updates (the same claim pattern Paparazzi and Postarella already use). A Durable Object
per organization is the upgrade path if one database becomes the bottleneck. Whether
Void lets an app define its own Durable Object class is **UNVERIFIED** (Void creates one
for Sandboxes; TECH_STACK 8.4 says not to hand-write that one). Analytics Engine can
feed a usage chart later.

Rough cost of our own ledger: about 4 to 6 D1 rows written per usage event (event row,
its index, the balance update, the outbox row). A million events a month is about 5M
rows, inside the 50M included. It costs nothing extra until usage is in the tens of
millions of events a month.

## 5. Three kinds of limit

| Kind | Question it answers | Example | Check | When money moves |
| --- | --- | --- | --- | --- |
| Hard quota on a level (gauge) | "Will this push the current amount past the cap?" | Hoard: 50 GB stored per org; 20 repos per namespace | Current level + requested amount <= cap. The level goes down too (deletes, GC) | Never directly; the plan sets the cap |
| Hard quota on a count per period | "Have they done more than N this period?" | 500 posts a month | Count in window + 1 <= cap. Resets each period | Never directly |
| Prepaid credits | "Is there balance left?" | Paparazzi: 10,000 credits, a job costs its sandbox seconds | Reserve before work, commit actual after, release on failure | Up front, when credits or a plan are bought |
| Metered billing (postpaid) | "Count it; charge later" | Postarella hosted: 2p per X post | Usually no block, but an optional spending cap turns it into a quota | In arrears, on the next invoice |

All four can be one table of allowances and one ledger. A plan grants allowances; an
allowance names a meter, a kind, a cap or a grant, and a period. Credits can mix with
metering ("credits first, then overage"), which is what Polar's credits plus metered
price does.

Words: to avoid clashing with the existing `entitlements` claim, this report uses
**plan** (what was bought), **allowance** (a limit or grant a plan gives on one meter),
**meter** (a named thing we count, such as `paparazzi.sandbox_seconds`) and **ledger**
(the record of usage). Decision 5.

## 6. Recommended design

### 6.1 Who owns what

```
 app (Hoard, Paparazzi, ...)                    provider (Polar, Stripe, manual)
   | kit.usage.reserve / commit / record          ^  checkout, portal, usage export
   v  (Bearer machine token, scope usage:write)    |  webhooks (signed)
 billing server (Void app, D1)  ------------------+
   plans, allowances, balances, reservations,
   usage ledger, outbox, webhook inbox
   | verifies tokens and asks auth for org membership like any app (D4)
   v
 auth server (unchanged)
```

Bouncer owns (source of truth):

- Plans and allowances per billing subject (an organization).
- The usage ledger and balances: every reservation, commit, record and adjustment.
- The decision "allowed or not". It never waits for a provider to answer.

A provider adapter owns:

- Customers, checkout, the customer portal, invoices, refunds, tax (if MoR).
- Turning provider webhooks into a small set of normalized events.
- Accepting usage exports (for metered prices) idempotently.

Provider balances (Polar's meter credits, Stripe credit grants) are not used to enforce.
They may disagree with ours at period edges; ours wins for access, theirs for money.
That split is the main tradeoff (flagged): two ledgers to reconcile, in exchange for
availability and provider neutrality.

### 6.2 Why a separate app, not inside `auth-server`

- The auth server's D1 already takes one write per API key check (DECISIONS
  2026-11-13). Usage events would compete with sign-in on one single-threaded database.
- Billing has different secrets (provider keys, webhook secrets) and a different blast
  radius. Keeping it out of auth matches "secrets and signing keys stay in auth-server
  only" in reverse.
- It proves the kit: the billing server verifies machine tokens with `kit` like any app.
- Cost: one more Worker and D1, one more template to deploy (D2 style). A company that
  does not sell anything does not deploy it.

Plan management screens (choose a plan, see usage) can live on the billing server's own
pages, on a subdomain, behind the shared session cookie (decision D1 in SPEC 4, not the
database). The auth server's account page
can link to them.

### 6.3 Interfaces

New `core` vocabulary (types and constants only, no dependencies, D9):

```ts
// packages/core/src/usage.ts
export type MeterKind = "gauge" | "counter" | "credits" | "metered";

export interface UsageDecision {
  allowed: boolean;
  meter: string;            // "paparazzi.sandbox_seconds"
  remaining: number | null; // null when unlimited
  resetsAt: string | null;  // ISO time for period counters
  reason?: "quota_exceeded" | "insufficient_credits" | "no_plan" | "billing_unavailable";
  upgradeUrl?: string;
}

export const ErrorCode = {
  // existing codes ...
  QuotaExceeded: "quota_exceeded",        // HTTP 402 or 429, see decision 7
  InsufficientCredits: "insufficient_credits",
} as const;
```

New permissions in `core`'s catalog (D3): `billing:read` and `billing:manage` for
organization owners and admins, and a machine scope `usage:write` that the operator
assigns to each app's client.

Billing server HTTP API (all JSON, all Bearer machine tokens, all idempotent where they
write):

| Route | Body | Result |
| --- | --- | --- |
| `GET /v1/subjects/:orgId/allowances` | | plan id, allowances, balances, period ends |
| `POST /v1/check` | `{ orgId, meter, amount }` | `UsageDecision`; changes nothing |
| `POST /v1/reservations` | `{ orgId, meter, amount, idempotencyKey, ttlSeconds, ref }` | `201 { reservationId, expiresAt }` or `402/429` with `UsageDecision` |
| `POST /v1/reservations/:id/commit` | `{ amount }` (actual, may be lower) | ledger entry; any unused part goes back |
| `POST /v1/reservations/:id/release` | | everything goes back |
| `POST /v1/events` | `[{ id, orgId, meter, value, at, attrs }]` | `{ inserted, duplicates }`, like Polar's ingest |
| `PUT /v1/gauges/:orgId/:meter` | `{ value, asOf, idempotencyKey }` | sets an absolute level (storage) |
| `POST /v1/webhooks/:provider` | provider payload | `2xx` after it is stored |

Kit client, a new entry point so apps that do not meter do not load it:

```ts
// @kiffcollective/bouncer-kit/usage  (plain fetch, no new dependency)
const usage = createUsageClient({
  url: env.BOUNCER_BILLING_URL,
  token: () => machineToken(),   // cached client_credentials token
  fetch: env.BILLING?.fetch,     // optional service binding
});

await usage.check(orgId, "paparazzi.sandbox_seconds", 600);
const r = await usage.reserve(orgId, "paparazzi.sandbox_seconds", 600, { key: jobId, ttl: 1200 });
await usage.commit(r.reservationId, actualSeconds);
await usage.record([{ id: deliveryId, orgId, meter: "postarella.posts.x", value: 1 }]);
```

Provider adapter (lives only in the billing server):

```ts
export interface BillingProvider {
  readonly id: "manual" | "polar" | "stripe";
  ensureCustomer(subject: { orgId: string; name: string }): Promise<{ customerId: string }>;
  checkoutUrl(subject: Subject, planId: string, returnUrl: string): Promise<string>;
  portalUrl(subject: Subject, returnUrl: string): Promise<string>;
  /** Must be safe to call twice with the same ids. */
  exportUsage(batch: UsageRecord[]): Promise<{ accepted: string[]; rejected: { id: string; why: string }[] }>;
  /** Verifies the signature, returns normalized events. Throws on a bad signature. */
  parseWebhook(request: Request): Promise<ProviderEvent[]>;
  /** Pulls the current truth, for reconciliation and for webhooks used as a nudge. */
  fetchSubscription(customerId: string): Promise<ProviderSubscription | null>;
}

type ProviderEvent =
  | { type: "subscription.active" | "subscription.past_due" | "subscription.canceled";
      eventId: string; customerId: string; planId: string; periodEnd: string; occurredAt: string }
  | { type: "credits.purchased"; eventId: string; customerId: string; meter: string; units: number }
  | { type: "refund"; eventId: string; customerId: string; orderId: string };
```

A `manual` provider comes first: the operator assigns a plan by hand, no money moves.
That alone gives every internal app real quotas.

### 6.4 Idempotent usage events

- Every write carries a key the app already has: Paparazzi's `jobId`, Postarella's
  `deliveryId`, Hoard's `<repo>/<oid>`. The ledger has a unique index on
  `(app, idempotency_key)`. A repeat returns the first result, so queue redelivery and
  client retries cannot double count.
- The same key goes to the provider (`external_id` for Polar, `identifier` for Stripe),
  so their side dedupes too.
- Events are never edited. Corrections are new entries of kind `adjustment` with a
  reason, written by the operator.
- Polar bills an event in the period it **receives** it, not by its timestamp; Stripe
  takes timestamps up to 35 days back. So export promptly, and expect small differences
  at period edges between our ledger and the invoice.

### 6.5 Reservation before expensive work

1. App calls `reserve` with an upper bound and a TTL. The billing server runs one
   statement: `UPDATE balances SET reserved = reserved + ? WHERE org = ? AND meter = ?
   AND granted - used - reserved >= ?`. One row changed means yes.
2. App does the work.
3. App calls `commit` with the actual amount (moves it from reserved to used, returns
   the rest) or `release` on failure.
4. A cron releases reservations past their TTL, so a crashed consumer cannot hold
   balance forever (the same sweep pattern as Paparazzi's stuck-job cron).
5. If actual is above the reservation (the estimate was wrong), commit still records
   it, the balance may go slightly negative, and the next reserve fails. Flagged
   tradeoff: refusing the commit would mean doing work for free; allowing it means a
   small overdraft.

### 6.6 Webhooks

- Verify the signature first (Polar documents Standard Webhooks style signing,
  **UNVERIFIED** in this pass; Stripe signs with its own header), then store the raw
  event in a `webhook_inbox` table keyed by the provider's event id, then answer 2xx.
  Processing happens from the inbox, so a slow step never makes the provider retry.
- Treat each webhook as a nudge: call `fetchSubscription` and apply the current state.
  That makes out-of-order and duplicate webhooks harmless.
- A daily reconcile cron calls `fetchSubscription` for every paying org, so a webhook
  lost for days still converges.
- The provider never grants roles or permissions, only plans and allowances. That is
  D17's rule carried over to payment providers.

### 6.7 When things are down

| What is down | Effect | Behaviour |
| --- | --- | --- |
| Provider | No new checkouts or portal; no usage export | Allowances keep working from our D1. Usage queues in the outbox (D1 rows, delivered by queue or cron; Void queues have no dead-letter queue, TECH_STACK trap 9). Past-due orgs keep access for a grace period (decision 8) |
| Billing server | Apps cannot check or reserve | Kit returns `billing_unavailable`. Each app chooses per meter: fail closed for expensive work (Paparazzi jobs) or open with a local record for cheap work, backfilled later with the same idempotency keys. Default fail closed, per SPEC 3 |
| Auth server | Machine tokens are JWTs checked against cached JWKS (D5), so calls keep working until the keys rotate | No change |

### 6.8 MCP

- Apps' MCP tools return the `UsageDecision` as a tool error (`isError`) with a plain
  message, for example "This job needs about 600 credits and the organization has 120
  left. Buy more at <url>." Paparazzi's error shape already allows that.
- The billing server can offer a read-only MCP endpoint later (`get_allowances`,
  `get_usage`) for users' agents, as an OAuth resource (SPEC 11). Spending tools (buy,
  change plan) stay out of MCP; they need a person in a browser.

## 7. Per-app examples

### 7.1 Paparazzi: prepaid credits for sandbox time

Meter `paparazzi.sandbox_seconds` (kind `credits`), plus a gauge
`paparazzi.concurrent_jobs` (cap per plan) and a plan setting for retention days.

```ts
// server/services/jobs.ts  (submit, HTTP and MCP share it)
export async function submitJob(principal: Principal, input: SubmitInput) {
  if (!principal.orgId) throw appError("forbidden", "Pick an organization first.");
  const job = await insertQueuedJob(principal, input);          // jobId is UUID v7
  const r = await usage.reserve(principal.orgId, "paparazzi.sandbox_seconds",
    MAX_JOB_SECONDS /* 13 min budget */, { key: job.id, ttl: 20 * 60 });
  if (!r.allowed) { await markJobRefused(job.id); throw quotaError(r); }
  await setReservation(job.id, r.reservationId);
  await queues.jobs.send({ jobId: job.id });
  return job;
}

// queues/jobs.ts  (consumer, after the claim)
try { result = await runSteps(job); }
finally {
  const seconds = Math.ceil(result.sandboxMs / 1000);
  if (seconds > 0) await usage.commit(job.reservationId, seconds);
  else await usage.release(job.reservationId);
  await sandbox.destroy();
}
```

- The existing measuring step (`cost.ts`) could shrink the reservation once the real
  dimensions are known, so a small job does not hold 13 minutes of credit.
- A `SandboxLimitError` retry keeps the same reservation (same `jobId` key).
- Price: a credit could be one `standard-4` second. Cloudflare's cost for that is about
  $0.00011 (Paparazzi SPEC 12: $0.40 an hour busy). Selling packs at a few times cost
  covers Polar's fee; that is a pricing decision for Paparazzi M3.

### 7.2 Hoard: storage quota per namespace

Meters `hoard.lfs_bytes` (gauge) and `hoard.repos` (gauge). Prerequisite: Hoard accepts
Bouncer credentials and maps a namespace to an organization. Today it has neither (SPEC
2, D2, D3); the MCP plan already expects the Bouncer kit later.

```ts
// LFS batch, operation "upload": sizes are in the request before we presign
const newBytes = await sumMissing(objects);           // HEAD in R2 skips existing oids
const r = await usage.reserve(orgId, "hoard.lfs_bytes", newBytes,
  { key: `${repo}/${batchHash}`, ttl: 3600 });
if (!r.allowed) return lfsError(507 /* or 403, decision 7 */, quotaMessage(r));
// presign PUT URLs as today; on the verify call (or a nightly gauge), commit
```

- Storage is a level, not a sum. A nightly cron lists the namespace prefix in R2 and
  calls `PUT /v1/gauges` with the true byte count. That corrects drift from forks
  (copies), GC (moves to `.trash/`) and anything the batch path missed.
- Open question for Hoard: does `.trash/` count until R2's 30-day rule deletes it?
  Counting it is honest about cost; not counting it is kinder to users.
- Billing by storage over time (GB-month) is the nightly gauge averaged over the month,
  exported as a metered usage at period end. Cloudflare's R2 rate goes from $0.015 to
  $0.0185 per GB-month for new pay-as-you-go subscriptions from 2027-01-01
  ([R2 pricing](https://developers.cloudflare.com/r2/pricing/)).
- The agent repo cap in Hoard's MCP plan ("a brake, not a quota") could become an exact
  `hoard.repos` gauge here.

### 7.3 Postarella: metered posts (only if hosted)

Postarella is single-tenant and lists billing as a non-goal. Usage billing only makes
sense if someone runs a hosted multi-tenant copy, which would change Postarella's spec,
not Bouncer's. If that happened:

```ts
// crons/dispatch.ts, after a delivery is claimed and the adapter returned
if (result.ok) {
  await markSent(delivery.id, result);
  await usage.record([{ id: delivery.id, orgId: post.orgId,
    meter: `postarella.posts.${delivery.network}`, value: 1, at: nowIso() }]);
}
```

- Record after `sent`, keyed by the delivery id, so the "never re-send" rule and billing
  agree: a failed or uncertain delivery is never charged.
- X's per-post cost could be a separate meter priced at cost plus a margin. A monthly
  spending cap per org turns it into a quota checked in `schedule_post`.
- For the self-hosted owner, none of this applies: no billing server, no kit usage.

## 8. Staged plan

Effort is for an agent with operator review. Cost is monthly running cost at small
scale. All of it is a rough estimate.

| Stage | What | Value | Effort | Running cost |
| --- | --- | --- | --- | --- |
| 0 | Operator answers section 10 (done 2026-12-09); SPEC section 18 and D29 to D39 written (done); VERIFY items checked before the stage that needs them (Void custom Durable Objects before stage 1; the chosen provider's webhook signing, ingest limits and fees before stage 3) | Avoids building the wrong shape | 1 to 2 days | $0 |
| 1 | `billing-server` template with the `manual` provider: plans, allowances, reservations, ledger, outbox, sweep cron, operator page. `core` types, `kit/usage` client, smoke script with a mock app | Real quotas for every internal app, no money involved | 1.5 to 2 weeks | About $0 on Workers Paid (already paid); D1 inside included amounts |
| 2 | Paparazzi on it (needs Paparazzi on the Bouncer kit, or at least machine tokens): credits, concurrency cap, retention per plan | First metered product, guards the most expensive resource (containers) | 1 week in Paparazzi | Same as above |
| 3 | First real provider adapter, **provider not chosen** (open decision): customers per org, checkout and portal links, webhook inbox, reconcile cron, usage export, credit packs. Built against the provider's sandbox until the operator signs up | Can take money; whether VAT is handled for us depends on the provider and is an open tax item | 1 to 1.5 weeks | Depends on the provider. For scale: Polar Starter 5% + 50¢ (+1.5% non-US cards); Stripe UK 1.5% + 20p plus Billing 0.7% |
| 4 | Hoard: kit adoption (separate plan), namespace to org mapping, `hoard.lfs_bytes` and `hoard.repos` gauges, nightly R2 gauge | Stops one team filling the bucket; enables storage plans | 1 to 2 weeks, mostly the kit adoption | R2 list operations for the nightly gauge (Class A, $4.50 per million) |
| 5 | Optional second provider adapter, to prove the interface is really neutral | Lower fees at volume, or a fallback provider | 1 week | Depends on the provider |
| 6 | Postarella hosted, only if decided in Postarella | Revenue from posts | Not estimated | Not estimated |

Worked fee example on a £10 sale (fees in USD converted loosely, **rough**): Polar
Starter about 5% + 50¢ ≈ £0.90 (≈ £1.05 on a non-US card). Stripe direct about 1.5% +
20p + 0.7% + 0.5% ≈ £0.47, but we then own VAT registration and filing wherever we owe
it.

Open tax and legal items, to handle later with an accountant or adviser, before any
real provider takes money (not settled here, tracked in `docs/TODO.md`):

- Whether selling to consumers and businesses abroad means registering for VAT (UK, EU
  One Stop Shop, others), and whether using an MoR removes that for us.
- Whether Polar's tax-inclusive fee base and payout currency affect our own VAT or
  income tax.
- Who is the seller on the invoice, and what refund and consumer rights terms we must
  offer under each provider.
- Whether any planned product (for example AI-adjacent tools) is "restricted" under
  [Polar's acceptable use policy](https://polar.sh/legal/acceptable-use-policy), which
  reviews accounts before payouts.

## 9. Risks

- **Two ledgers drift.** Ours enforces, the provider invoices. Mitigation: same
  idempotency keys both sides, prompt export, a monthly report comparing totals.
- **Org-only billing leaves some principals out.** Machine tokens and users with no
  active organization have no `orgId`; metered calls for them are refused. Fine for
  internal apps; a nuisance for solo users (decision 2).
- **Extra network hop per expensive action.** One call to reserve and one to commit per
  job. Cheap for Paparazzi jobs (minutes long), noticeable if anyone meters per request.
  Mitigation: per-request metering uses `record` in batches, not `reserve`.
- **D1 single writer.** All orgs share one database. Fine at our scale (thousands of
  writes a second at millisecond queries); the Durable Object path exists if not.
- **Provider risk.** Lemon Squeezy shutting down within two years of its acquisition is
  the warning. The adapter interface and our own ledger limit the damage to rewriting
  one adapter and moving customers.
- **Polar specifics.** Fees rose for new organisations in May 2026; external
  contributions to its repo are closed; the Better Auth plugin's org support is
  experimental. Using the API through our adapter limits exposure to the plugin.
- **Scope creep.** Billing grows forever (coupons, trials, tax IDs, dunning). Keep those
  in the provider's hosted pages; Bouncer only stores plans, allowances and usage.
- **Apps not yet on Bouncer.** Hoard and Paparazzi must adopt the kit first; Postarella
  may never. The billing value depends on M5 (second app) happening.

## 10. Decisions for the operator

Operator's answer, 2026-12-09: the design and the limit kinds are accepted as planning
only. Rows 1, 2 and 4 to 10 are accepted as recommended and recorded as D29 to D39 in
`docs/SPEC.md` section 4. Row 3 is answered "manual adapter first; the real provider is
a later, open decision". Row 11 belongs to Hoard. Row 12 is accepted: Postarella stays
out. Tax and legal points (section 8) are open items for later.

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | Where does billing live? | (a) inside `auth-server`; (b) a new template app `apps/billing-server` in this repo; (c) each app on its own | **(b).** Keeps auth's database and secrets apart, proves the kit, optional to deploy. Changes nothing in D1 to D28 |
| 2 | Who is the billing subject? | (a) organization; (b) user; (c) both | **(a) organization**, matching how keys and principals already act (SPEC 10). A solo user gets a personal organization. A per-member cap inside an org can be added later as a meter dimension |
| 3 | First provider | Polar, Stripe Billing, Stripe Managed Payments, manual only | Recommended: manual first, Polar next. **Operator 2026-12-09: manual first; the real provider stays open.** Polar, Stripe and the others remain candidates |
| 4 | Use a provider's Better Auth plugin (such as `@polar-sh/better-auth`) in the auth server? | (a) yes; (b) no, call the provider's API from the billing server's adapter | **(b), accepted as D33.** The plugins are user-first, Polar's org sync is experimental, a third-party plugin would sit in auth beside D8's exact-version rule, and it ties us to one provider. Any provider SDK in the billing server needs a dependency approval (AGENTS.md) |
| 5 | Vocabulary | Reuse `entitlements`; or new words | **New words: plan, allowance, meter, ledger.** `entitlements` already means role permissions in tokens |
| 6 | `Principal` and tokens | Add plan or balance claims; or keep them out | **Keep out.** `Principal` stays minimal (SPEC 10). Allowances change faster than a 15-minute token, and putting them in tokens would freeze them (D5) |
| 7 | HTTP status for refusals | 402, 403 or 429 | **402 with `quota_exceeded` or `insufficient_credits`** for plan limits, 429 only for rate limits (the existing `rate_limited`). Hoard's LFS clients may need 403 or 507 instead; check what git-lfs shows the user |
| 8 | Behaviour when unpaid or down | Grace period length; fail open or closed per meter | **7-day grace for past-due, fail closed for expensive meters, apps may choose open for cheap ones** |
| 9 | Kit packaging | New subpath in `kit`; or a new package | **Subpath `bouncer-kit/usage`, no new dependency.** Apps that do not meter do not load it. Revisit a separate package if it grows |
| 10 | Hard counter store | D1 conditional updates; Durable Object per org | **D1 now**, Durable Object only if contention shows. Simpler and matches the existing claim pattern |
| 11 | Hoard `.trash/` and forks in the storage count | Count or not | **Count forks (they are real copies), do not count `.trash/`.** Hoard's call, recorded in Hoard |
| 12 | Postarella | Leave out; or plan a hosted copy | **Leave out** until Postarella itself decides to host. Nothing in Bouncer depends on it |

## 11. Sources

Bouncer: `docs/SPEC.md`, `docs/DECISIONS.md`, `docs/TECH_STACK.md`, `docs/roadmap/v1.md`,
`packages/core/src`, `packages/kit/src`. Apps (read-only): `X:/X/KIFF/hoard/docs/SPEC.md`,
`hoard/docs/DECISIONS.md`, `hoard/docs/roadmap/mcp.md`, `paparazzi/docs/SPEC.md`,
`paparazzi/docs/roadmap/v1.md`, `postarella/docs/SPEC.md`. Void 1.4.0 docs in
Paparazzi's `node_modules/void/docs/reference/api/resources.md` (`void/limits`).

Providers (read 2026-12-09):

- Polar: [fees](https://polar.sh/docs/fees), [merchant of record](https://polar.sh/docs/merchant-of-record/introduction),
  [supported countries](https://polar.sh/docs/merchant-of-record/supported-countries),
  [acceptable use](https://polar.sh/legal/acceptable-use-policy),
  [usage billing](https://polar.sh/docs/features/usage-based-billing/introduction.md),
  [event ingestion](https://polar.sh/docs/features/usage-based-billing/event-ingestion.md),
  [metered prices](https://polar.sh/docs/features/usage-based-billing/billing.md),
  [credits](https://polar.sh/docs/features/usage-based-billing/credits),
  [benefits](https://polar.sh/docs/features/benefits/introduction),
  [Better Auth adapter](https://polar.sh/docs/integrate/sdk/adapters/better-auth.md),
  [repo](https://github.com/polarsource/polar)
- Stripe: [UK pricing](https://stripe.com/gb/pricing), [Billing pricing](https://stripe.com/billing/pricing),
  [usage-based billing](https://docs.stripe.com/billing/subscriptions/usage-based),
  [recording usage](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api),
  [billing credits](https://docs.stripe.com/billing/subscriptions/usage-based/billing-credits),
  [Entitlements](https://docs.stripe.com/billing/entitlements.md?dashboard-or-api=api),
  [Tax pricing](https://stripe.com/tax/pricing),
  [Managed Payments](https://docs.stripe.com/payments/managed-payments),
  [eligibility](https://docs.stripe.com/payments/managed-payments/eligibility.md)
- Better Auth plugins: [Stripe](https://better-auth.com/docs/plugins/stripe),
  [Polar](https://better-auth.com/docs/plugins/polar), [Autumn](https://better-auth.com/docs/plugins/autumn),
  [Chargebee](https://better-auth.com/docs/plugins/chargebee), [Creem](https://better-auth.com/docs/plugins/creem),
  [Dodo Payments](https://better-auth.com/docs/plugins/dodopayments), [Commet](https://better-auth.com/docs/plugins/commet),
  [plugin list](https://better-auth.com/docs/plugins)
- Others: [Paddle pricing](https://www.paddle.com/pricing), [Paddle usage billing](https://developer.paddle.com/build/usage-based-billing),
  [Lemon Squeezy shutdown](https://www.lemonsqueezy.com/blog/saying-goodbye-to-lemon-squeezy),
  [Creem pricing](https://www.creem.io/pricing), [Dodo pricing](https://dodopayments.com/pricing),
  [Autumn docs](https://docs.useautumn.com), [Autumn check](https://docs.useautumn.com/api-reference/core/check.md),
  [Autumn track](https://docs.useautumn.com/api-reference/core/track.md),
  [Autumn pricing](https://useautumn.com/pricing), [Autumn changelog](https://docs.useautumn.com/changelog/changelog.md),
  [OpenMeter](https://github.com/openmeterio/openmeter), [OpenMeter pricing](https://openmeter.io/pricing),
  [Lago](https://github.com/getlago/lago), [Lago pricing](https://getlago.com/pricing),
  [Lago integrations](https://getlago.com/docs/integrations/introduction)
- Cloudflare: [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/),
  [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/),
  [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/),
  [Queues pricing](https://developers.cloudflare.com/queues/platform/pricing/),
  [Analytics Engine sampling](https://developers.cloudflare.com/analytics/analytics-engine/sampling/),
  [Analytics Engine pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/),
  [rate limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/),
  [KV](https://developers.cloudflare.com/kv/concepts/how-kv-works/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

Still **UNVERIFIED** after this pass: Polar ingest rate limits and how fast a balance
read reflects a fresh event; Polar's webhook signing scheme; whether `@polar-sh/better-auth`
runs on Workers (its docs say Node.js 24 or later); Stripe Managed Payments fee stacking
and usage billing support; Autumn's licence; Commet's MoR claim; Queues' at-least-once
wording; whether Void supports app-defined Durable Objects.
