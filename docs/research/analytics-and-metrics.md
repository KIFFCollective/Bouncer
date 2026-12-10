# Analytics and metrics across KIFF products

Status: research and recommendation, 2026-12-09. The operator accepted the section 9
recommendations on 2026-12-09 as planning only, outside v1 (SPEC section 19, D40 to D48,
`docs/roadmap/metrics.md`). Nothing is built, installed or signed up for.
Tags used below: **[verified]** read in the source linked; **[unverified]** believed true but
not confirmed in this pass; **[confirm]** a legal, tax or policy point for an adviser, not a
conclusion.

## 1. Summary and recommendation

We are really talking about three different things, and they must stay apart:

1. **Product analytics**: how people use a product (which features, which formats, where
   setup is abandoned). Anonymous, aggregate, allowed to be sampled or lost, optional.
2. **Operational metrics**: whether a deployment is healthy (errors, latency, queue age,
   sandbox time). Belongs to whoever runs the deployment, in their own Cloudflare account.
3. **Billing usage**: what an organization consumed, for quotas and money. Exact,
   idempotent, per organization, kept and audited. Already designed in Bouncer's usage
   ledger (Bouncer SPEC section 18, D29 to D39). It is not analytics and never runs
   through an analytics tool.

My honest recommendation:

- **Measure only deployments KIFF runs. Self-hosted copies send nothing to KIFF, ever, in
  v1.** No "phone home" switch at all for now. That is the simplest way to make opt-in
  real: a self-hoster who does nothing gets no metrics code path, no network calls and no
  extra Cloudflare resources.
- **Build one tiny provider-neutral package** (working name `@kiffcollective/bouncer-metrics`, in this repo as `packages/metrics`)
  whose default is a no-op. A deployer turns it on with one variable plus one binding or
  endpoint. Two adapters to start: Cloudflare **Analytics Engine** for server-side events
  and operational counts, and a **Plausible-compatible HTTP** adapter, which covers Traks,
  Plausible and others with one piece of code.
- **For operational health, use what Cloudflare already gives us**: Workers Logs and traces
  (on by default for new Workers) plus Analytics Engine counts. No new product needed.
- **For web page analytics on KIFF-run pages**, start with **Cloudflare Web Analytics**
  (free, cookieless, nothing to deploy). Trial **Traks** later, in its own Cloudflare
  account, if we want custom events, goals, funnels or MCP access to the numbers.
- **Do not use Sundo** in the products. Its licence forbids publishing the code, so it
  cannot go into open-source repos, and it measures marketing pages, not APIs, MCP or jobs.
- **Better Watch Later gets no telemetry.** Its Firefox manifest declares that it collects
  no data, and that promise is part of why people install it.

## 2. What would be measured, and where

From the specs (read only):

| Product | Surfaces | Self-hostable | Notes for metrics |
| --- | --- | --- | --- |
| Hoard (AGPL-3.0) | Git and LFS over HTTP, `/admin` routes, weekly GC cron in a Sandbox | Yes, open source | No web UI (SPEC section 2). Only server-side events make sense. |
| Paparazzi (AGPL-3.0) | HTTP API, MCP (`POST /api/mcp`), queue consumer driving a Sandbox, sweeper cron, optional dashboard | Not planned (SPEC section 1 lists "no self-hosted deployment" as a candidate non-goal) | Already records sandbox seconds per job (SPEC section 9). That number feeds billing, not analytics. |
| Postarella (AGPL-3.0) | MCP, Svelte dashboard, dispatch cron, network adapters | Yes, single tenant, "easy for others to deploy" | SPEC section 3 lists "analytics" as a non-goal, meaning reading network stats. Its owner is the only user, so product analytics only help that owner. |
| Bouncer (MIT) | Auth server template, `core` and `kit` npm packages, planned billing server | Yes, a company deploys its own | Owns the usage ledger (section 18). The kit runs inside every app. |
| kiff-ui | Shared UI kit (README only so far) | Used by all apps | Natural home for a consent-aware analytics snippet component. |
| Better Watch Later (GPL-3.0) | Browser extension | Runs on users' machines | `manifest.json` declares `data_collection_permissions: { required: ["none"] }`. |

All Void apps can declare extra Cloudflare bindings (Analytics Engine datasets, service
bindings, observability) in the `cloudflare` block of `void.config.ts`, which Void passes
through to the Worker config [verified, Void 1.13.0 `docs/reference/config.md`, "cloudflare"].
Void's own docs note that an Analytics Engine binding fails to deploy with code 10089 until
Analytics Engine is enabled on the account [verified, Void `docs/guide/platform/installation/prerequisites.md`].
That matters: **an Analytics Engine binding must never be in a product's default config**, or
a self-hoster's first deploy can fail.

## 3. The candidates

### Sundo (sundo.gs, "Sundogs")

- **What it is**: "The self-hosted MCP and control plane for your sites." A set of 12 apps
  for marketing sites (forms, popups, reviews, SEO, cookie consent, analytics and more),
  installed by an AI agent into a site deployed on your own Cloudflare account
  [verified, [sundo.gs](https://sundo.gs/), [agents.md](https://sundo.gs/agents.md)].
- **Analytics app**: page views, visits, sources and conversions from its other apps. Stored
  in the site's own D1. Daily counts "carry no id, cookie or IP"; visit sources kept 90
  days against "a code that changes every day (not their IP)"; conversions kept 400 days by
  default. It works by editing pages as they are served. No custom or server-side event API
  found. Six MCP tools: `analytics_summary`, `analytics_sources`, `analytics_pages`,
  `analytics_conversions`, `analytics_purge`, `analytics_settings_save`. Data export not
  found. Status: "Beta", app 0.4.10, core 0.33.4
  [verified, [docs/apps/analytics.md](https://sundo.gs/docs/apps/analytics.md), [docs/core.md](https://sundo.gs/docs/core.md)].
- **Deploy and resources**: Workers or Pages on the Cloudflare free plan, D1, with a "Spend
  Guard" capping D1 rows. A VPS behind Cloudflare DNS is beta [verified, core.md].
  Analytics Engine, R2, KV, Queues: none found [unverified].
- **Cost**: core and Analytics free on any number of sites; paid apps $7 or $19 per site
  one-time, 12 months of updates [verified, [sundo.gs/pricing](https://sundo.gs/pricing)].
- **Licence**: custom, not open source. Free licence says "Don't sell, share or publish it,
  except inside a site you deliver to a client" [verified, [license.md](https://sundo.gs/account/license.md)];
  paid apps under a separate commercial licence [verified, [commercial.md](https://sundo.gs/account/license/commercial.md)].
- **Maintainer and maturity**: SocialKreature LLC dba Sundogs, Olympia, WA; founded
  2026-11-01 [verified, [about.md](https://sundo.gs/about.md)]. Public GitHub has only an
  issue tracker ([sundoggs/support](https://github.com/sundoggs/support), 0 stars). Product
  source not public [verified as not found].
- **Privacy**: "your site never sends anything to us"; the admin page reads a public
  version list, which `SITE_APPS_UPDATE_FEED=off` turns off. The site owner is the
  controller [verified, [privacy.md](https://sundo.gs/legal/privacy.md)]. The sundo.gs store
  itself uses Google Analytics.
- **Fit for KIFF**: poor. The licence rules it out for AGPL and MIT repos, it has no
  server-side events, and it targets HTML pages, not APIs, MCP or jobs. At most it could be
  considered for KIFF's marketing website, and even there it is five weeks old and beta.

### Traks (traks.dev)

- **What it is**: "Self-hosted, privacy-friendly web analytics built entirely on
  Cloudflare." A Plausible-style dashboard: pageviews, sources, custom events with props,
  goals, funnels (2 to 8 steps), segments, realtime view, public share pages, teams
  [verified, [README](https://github.com/shivamanupadi/traks), [traks.dev/docs](https://traks.dev/docs)].
- **Architecture and resources**: two Workers (collect, api), a per-site SQLite Durable
  Object for "today" and realtime, D1 (Better Auth and metadata), KV, an R2 bucket with Data
  Catalog (Iceberg), a Pipelines stream and sink, and R2 SQL for history. Needs **Workers
  Paid** and R2 enabled [verified, README and docs]. These Cloudflare products were renamed
  Basin Pipelines, Basin Catalog and Basin SQL when Basin went GA on 2026-10-01; old
  resources "will continue to work and will be deprecated over time"
  [verified, [Basin changelog](https://developers.cloudflare.com/changelog/product/basin/)].
  Traks's README still calls them open beta, so it may need migration work later.
- **Deploy**: wizard at traks.dev/deploy using temporary Cloudflare OAuth or pasted tokens,
  plus a separate storage token that stays in the instance; one-click update and destroy;
  "traks.dev keeps no record of your instance" [verified, README]. Can also be deployed from
  the repo with wrangler (developer instructions in README) [verified]. Updates are manual
  [verified, docs]. Whether the dashboard's "update available" check calls traks.dev from
  the instance or from the browser [unverified].
- **Cost** (maintainer's model): about $5 a month for 100k pageviews, $7 for 5M, $42 for
  10M, $410 for 50M; above about 6M pageviews the Durable Object row writes dominate
  [verified as the maintainer's claim, README "What it costs to run"]. Pipelines, Catalog
  and R2 SQL billing live since 2026-08-03 [verified, Basin changelog]. Uses one of the
  account's Pipelines stream, sink and pipeline slots.
- **Licence**: MIT [verified, GitHub licence API]. The npm CLI says "SEE LICENSE IN
  https://traks.dev" [verified, `npm view @traks/cli`]; the docs say there is no CLI, so
  the CLI (0.1.0, 2026-08-05) looks abandoned.
- **Maintainer and maturity**: one main author (`shivamanupadi`, 266 of about 280 commits),
  354 stars, 29 forks, 7 open issues, 30 releases from v0.1.1 (2026-09-04) to v0.1.48
  (2026-11-04), last push 2026-11-18 [verified, GitHub API]. The traks.dev site promotes
  the author's other "Papermint" apps. Bus factor of one.
- **Privacy**: no cookies; visitors counted with a daily rotating hash
  `HMAC(secret + date, ip + ua + siteKey)`; "raw IP addresses are never stored"; city-level
  geo from Cloudflare; dashboard calls no third party [verified, README]. GDPR wording,
  retention and a privacy page: not found in this pass [unverified]. Whether a daily hash of
  IP and user agent counts as personal data under GDPR or needs consent under ePrivacy
  rules [confirm].
- **SDKs and server-side**: one `t.js` script, SPA aware; install guides for Next.js, React,
  Vue, Nuxt, Astro, SvelteKit and others. The collector accepts **Plausible-compatible**
  payloads on `/api/event`, including the Plausible Events API shape, so any server can
  send events [verified, docs "Migrate from Plausible"]. Site keys only accept events from
  the registered domain [verified]; how server-side senders pass that check [unverified].
- **API, MCP, export**: every instance has an MCP server (`/api/mcp`, Streamable HTTP,
  bearer token with read or manage scope; tools include `get_stats`, `get_custom_events`,
  goals and funnels) and a REST API under `/api` [verified, docs]. Raw data sits in Iceberg
  tables in your own R2, queryable with R2 SQL, so export is possible in principle; a
  built-in export button was not found [unverified].
- **Fit for KIFF**: good for web pages KIFF runs, if we want more than Cloudflare Web
  Analytics. Not a fit for operational metrics, and too heavy to ask self-hosters to run.

### Cloudflare's own products

| Product | What it is good for | Cost and limits | Source |
| --- | --- | --- | --- |
| Workers Logs and traces (observability) | Operational: errors, logs, traces, per deployment. On by default for new Workers; `observability.enabled`, `head_sampling_rate`. OpenTelemetry export to other tools | Paid: 50 GB a month included, then $0.25/GB; 7 days retention | [verified, [observability](https://developers.cloudflare.com/workers/observability/), [pricing](https://developers.cloudflare.com/observability/pricing/), [OTel export](https://developers.cloudflare.com/workers/observability/opentelemetry-export/)] |
| Analytics Engine | Server-side counts from Workers: product events and operational counters, queried with SQL | Free: 100k points a day. Paid: 10M a month then $0.25/M; billing not live yet. Kept 3 months. Up to 20 blobs, 20 doubles, 1 index per point; 250 points per invocation. Must be enabled on the account | [verified, [pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/), [limits](https://developers.cloudflare.com/analytics/analytics-engine/limits/)]; sampling at high volume [unverified] |
| Web Analytics | Page views on web pages, cookieless, beacon script or automatic injection for proxied zones | Available on all plans; no custom events [unverified] | [verified, [web-analytics](https://developers.cloudflare.com/web-analytics/); cookieless claim in [Cloudflare blog](https://blog.cloudflare.com/privacy-first-web-analytics/)] |
| Basin (Pipelines, Catalog, SQL) | Large event history in Iceberg on R2; what Traks is built on | Pipelines ingest free, 50 GB per dimension included; SQL $2.50/TB scanned, 10 GB included | [verified, Basin changelog, [R2 SQL pricing](https://developers.cloudflare.com/changelog/post/2026-05-11-r2-sql-pricing-announced/)] |
| GraphQL Analytics API | Account-level request metrics we already get for free | Included | [verified, [graphql-api](https://developers.cloudflare.com/analytics/graphql-api/)] |

Basin is overkill for KIFF's volumes today. Analytics Engine plus Workers Logs covers
server-side events and operations with no new resources beyond one dataset per app.

### Comparison

| | Sundo | Traks | CF Web Analytics | CF Analytics Engine | CF Workers Logs |
| --- | --- | --- | --- | --- | --- |
| Kind | Site toolkit with analytics app | Web analytics app | Web analytics | Event store | Logs and traces |
| Where it runs | Your CF account | Your CF account | Cloudflare service | Your CF account | Your CF account |
| Licence | Proprietary, no redistribution | MIT | Service | Service | Service |
| Maturity | Beta, company 5 weeks old | v0.1.48, one main author, active | Mature | Mature, billing not yet on | Mature |
| CF plan | Free | Workers Paid | Any | Free or Paid | Free or Paid |
| Extra resources | D1 | 2 Workers, DO, D1, KV, R2, Pipelines, SQL | None | One dataset | None |
| Cookies | Declared per app, consent app | None | None | N/A (server) | N/A (server) |
| Server-side events | No | Yes (Plausible API) | No | Yes (binding) | Yes (logs) |
| API, MCP, SQL | MCP (6 tools) | MCP and REST | GraphQL [unverified] | SQL API | Query UI, OTel export |
| API, MCP, jobs covered | No | Partly, via server events | No | Yes | Yes |
| Can self-hosters skip it | Not relevant | Yes if optional | Yes | Yes if no binding | Yes, and it stays in their account |

## 4. Opt-in design

### Rules

1. **Off by default.** With no configuration: no script tag, no network call, no binding,
   no resource, no extra bundle cost beyond a no-op.
2. **Two switches, both needed.** A variable that names the provider, and the provider's
   resource (a binding or an endpoint). A variable without its resource stays off and says
   so on the health route; it never crashes the app.
3. **Data stays with the deployer.** Every adapter writes into the deployer's own account
   or to an endpoint the deployer typed in. No KIFF default endpoint exists in the code.
4. **Deployer opt-in and end-user consent are separate layers.** The deployer decides
   whether the instance measures anything. Each person using it can still say no.
5. **Event catalog with allowlisted props.** Apps can only send declared events with
   declared props. No free-text, no user ids, no emails, no IPs, no file names, no post text.
6. **Never on the hot path.** Recording never throws, never awaits in the request, and
   flushes with `ctx.waitUntil`.
7. **Billing usage never goes through this package**, and this package never reads the
   ledger.

### How a deployer turns it on

```ts
// void.config.ts in the deployer's own copy. Not in the repo's default config.
cloudflare: {
  analytics_engine_datasets: [{ binding: "METRICS", dataset: "paparazzi_events" }],
},
```

```sh
void secret put KIFF_METRICS   # value: analytics-engine
# or, for a Plausible-compatible collector such as Traks:
# KIFF_METRICS=plausible
# KIFF_METRICS_ENDPOINT=https://analytics-collect.example.com/api/event
# KIFF_METRICS_SITE=paparazzi.example.com
```

For browser pages, kiff-ui renders the tracker tag only when the app passes a
`webAnalytics` config, and the app's CSP `script-src` and `connect-src` gain the collector
host only in that case.

### Code shapes

```ts
// @kiffcollective/bouncer-metrics (MIT, no dependencies; name open)
export type Prop = string | number | boolean;

export interface MetricEvent {
  name: string;                 // from the app's catalog, e.g. "job_finished"
  props?: Record<string, Prop>; // only allowlisted keys survive
  value?: number;               // optional number, e.g. duration in ms
}

export interface MetricsSink {
  readonly enabled: boolean;
  record(event: MetricEvent): void;      // never throws, never awaits
  flush(): Promise<void>;                // call via ctx.waitUntil
}

export const noopSink: MetricsSink = {
  enabled: false,
  record() {},
  async flush() {},
};

export type Consent = "granted" | "denied" | "unknown";

export function createMetrics(
  env: Record<string, unknown>,
  catalog: Catalog,
  opts: { consent?: Consent } = {},
): MetricsSink {
  const provider = env.KIFF_METRICS;
  if (!provider || provider === "off") return noopSink;
  if (opts.consent === "denied") return noopSink;
  switch (provider) {
    case "analytics-engine":
      return env.METRICS ? analyticsEngineSink(env.METRICS, catalog) : misconfigured("METRICS binding missing");
    case "plausible":
      return env.KIFF_METRICS_ENDPOINT ? plausibleSink(env, catalog) : misconfigured("endpoint missing");
    case "console":
      return consoleSink(catalog); // local development only
    default:
      return misconfigured(`unknown provider ${String(provider)}`);
  }
}
```

```ts
// Each app declares its catalog. Unknown events and props are dropped, and a test fails.
export const catalog = defineCatalog({
  job_finished: { props: ["status", "format", "source_kind", "via"], value: "duration_ms" },
  upload_completed: { props: ["via"] },
});
```

The Analytics Engine adapter maps `name` to the index, allowlisted props to blobs in a
fixed order, and `value` to a double. The Plausible adapter batches and posts the
Plausible Events API shape from `flush()`. A later OpenTelemetry adapter can be added
without touching apps.

Operational metrics use the same sink with a separate catalog and dataset (for example
`paparazzi_ops`), so product and operational data never share a table.

### End-user consent layer

- Server-side events carry no identifier for a person, so most need no per-person state.
  Whether aggregate, identifier-free server counts need consent [confirm].
- Browser trackers (Traks, Web Analytics) run only if the deployer enabled them and the
  browser does not send `Sec-GPC: 1` or `DNT: 1`. Whether that is enough without a banner
  for cookieless trackers in the UK and EU [confirm].
- Signed-in dashboards get a per-account "share anonymous usage" setting, default to be
  decided (see decisions). The app passes it as `consent` to `createMetrics`.
- MCP and API clients have no consent UI, so only identifier-free counts are recorded there.
- The privacy page of each KIFF-run deployment lists exactly the catalog in use.

### Testing that nothing is sent when off

1. **Unit**: `createMetrics({}, catalog)` returns `noopSink`; every misconfiguration returns
   a disabled sink; `consent: "denied"` returns `noopSink`.
2. **No-network guard**: the whole test suite runs with outbound fetch blocked
   (`fetchMock.disableNetConnect()` in `@cloudflare/vitest-pool-workers`, or a `fetch` stub
   that fails the test) and no `KIFF_METRICS`. Any call to a collector fails CI.
3. **Rendered HTML**: a snapshot test asserts no tracker `<script>` and no collector host in
   CSP when off.
4. **Default config check**: a CI script fails if the committed `void.config.ts` declares an
   `analytics_engine_datasets` binding or a collector URL.
5. **Bundle check**: grep the built Worker and client bundle for known collector hosts; none
   may appear as literals.
6. **Catalog test**: recording an undeclared event or prop throws in tests and is dropped in
   production.

## 5. Events worth measuring (few, each with its question)

Only on KIFF-run deployments, unless a self-hoster turns it on for themselves.

| Product | Event | Kind | Question it answers |
| --- | --- | --- | --- |
| Paparazzi | `job_finished` {status, format, source_kind, via: http/mcp}, value duration | Product + ops | Which output formats and inputs matter, and which fail? |
| Paparazzi | `job_rejected_cost` {quality} | Product | How often does the cost check stop people, and at which quality? |
| Paparazzi | `queue_wait` value seconds | Ops | Are we short of sandboxes? |
| Hoard | `lfs_batch` {operation, result} | Ops | Is LFS working, and how often do tokens fail (expired vs wrong)? |
| Hoard | `gc_run` {mode, repos, trashed} | Ops | Is GC keeping up, and is it safe to leave report mode? |
| Postarella | `delivery_finished` {network, status} | Ops for the owner | Which network adapter is breaking? |
| Postarella | `post_scheduled` {via: mcp/dashboard} | Product | Do people post through the AI client or the dashboard? |
| Postarella | `connection_setup` {network, step} | Product | Where do people give up when connecting a network? |
| Bouncer | `login` {provider} | Product | Which outside identity providers are actually used? |
| Bouncer | `verify` {credential: session/key/jwt, result}, value ms | Ops | Is auth fast and up for every app? |
| kiff-ui | page views on dashboards (via the web tracker) | Product | Which dashboard pages are used at all? |
| Better Watch Later | none | | Use AMO user counts and GitHub issues instead. |

Not on this list on purpose: Paparazzi sandbox seconds per organization and Hoard stored
bytes. Those are billing meters and go to Bouncer's ledger with idempotency keys.

## 6. Analytics, operations and billing: where they differ

| | Product analytics | Operational metrics | Billing usage (Bouncer ledger) |
| --- | --- | --- | --- |
| Question | How is it used? | Is it healthy? | What does this organization owe or have left? |
| Subject | Nobody (aggregate) | The deployment | The organization (D32) |
| Accuracy | Sampling and loss are fine | Approximate is fine | Exact; idempotency key per write; never sampled |
| Retention | Short (90 days) | Short (7 to 90 days) | Long, audited, corrections only by adjustment |
| Optional | Yes, deployer and user | Deployer's choice, in their own account | Required wherever billing is on |
| Store | Analytics Engine or web tool | Workers Logs, Analytics Engine | D1 in the billing server |
| Failure | Drop silently | Drop, alert on gaps | Fail closed for expensive meters (D37) |

Rules to keep them apart:

- The billing server never reads Analytics Engine or a web analytics tool to decide access
  or charge money. Analytics Engine data is kept only 3 months and is not exact.
- Analytics events never carry `orgId`, principal ids or ledger keys. Otherwise analytics
  becomes a second, unaudited billing record and a source of personal data.
- An app that needs both (Paparazzi job finished) makes two calls: `usage.commit(...)` from
  the Bouncer kit, and `metrics.record(...)`. They share no code.
- Revenue or usage reports for KIFF come from the ledger itself, not from analytics.

## 7. Staged plan

| Stage | Work | Effort | Running cost |
| --- | --- | --- | --- |
| S0 | Operator answers section 9 | none | $0 |
| S1 | `@kiffcollective/bouncer-metrics`: no-op, console and Analytics Engine sinks, catalog, the six tests in section 4 | 3 to 4 days | $0 |
| S2 | Paparazzi (KIFF-run) on S1: ops and product events, one saved SQL query per question | 2 days | Inside Workers Paid; Analytics Engine billing not live, then 10M points a month included |
| S3 | Cloudflare Web Analytics on KIFF-run web pages through a kiff-ui component gated by config | 1 day | $0 |
| S4 | Hoard, Bouncer, Postarella events behind the same switch; README section "Metrics are off unless you turn them on" in each repo | 1 day per app | $0 for self-hosters |
| S5 (optional) | Traks trial in a separate Cloudflare account, deployed from a pinned commit with wrangler; Plausible-compatible sink | 2 to 3 days | About $5 a month (Workers Paid on that account) at our volume |
| Later | OpenTelemetry export of logs and traces if we outgrow 7 days | 1 day | Depends on the tool |

The Bouncer usage ledger stays on its own roadmap (U1 to U4) and does not depend on any of
this.

## 8. Risks

- **Personal data creeping in** through props such as file names, post text or emails.
  Mitigated by the allowlisted catalog and a test.
- **A binding in the default config** breaks self-host deploys (code 10089) or quietly
  creates a dataset. Mitigated by the config check in CI.
- **Traks**: one main maintainer, v0.1, built on Basin products that are being renamed with
  old resources deprecated "over time"; the deploy wizard asks for broad Cloudflare access.
  Mitigated by a separate account, deploying from source, and keeping the Plausible API as
  the only coupling, so Plausible or another collector can replace it.
- **Sundo**: licence incompatible with open source; very young company.
- **Analytics Engine** pricing not yet billed, so costs may change; 3 month retention.
- **Workers Logs** can hold personal data if apps log it; this is the deployer's data, but
  KIFF code should not log tokens, emails or content.
- **Legal**: whether cookieless hashing and aggregate counts need consent, privacy notices
  for KIFF-run services, and data processing terms with Cloudflare [confirm]. Firefox and
  Chrome store rules if BWL ever collected data [confirm].

## 9. Decisions for the Operator

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | May self-hosted copies ever report to KIFF? | No, not in v1. Revisit only with a separate explicit opt-in and a published list of fields. |
| 2 | Backend for server-side events and ops on KIFF-run deployments | Analytics Engine plus Workers Logs, behind the neutral package. |
| 3 | Web page analytics for KIFF-run pages | Cloudflare Web Analytics now; Traks trial (S5) only if we need custom events, funnels or MCP. |
| 4 | Sundo | Do not use in products. Optional look for the marketing website only. |
| 5 | Where the metrics package lives | In the Bouncer monorepo as a separate MIT package, reusing its npm publishing; it must not depend on `core` or `kit`. |
| 6 | Default for the per-account "share anonymous usage" setting on KIFF-run dashboards | Off until an adviser confirms on is acceptable [confirm]; server-side identifier-free counts on. |
| 7 | Retention | 90 days for product events, 7 days for logs; aggregate anything kept longer. |
| 8 | Better Watch Later | No telemetry. |
| 9 | If Traks is adopted: wizard or source deploy, and which account | Deploy from a pinned commit with wrangler into a separate Cloudflare account. |

## Sources

- KIFF specs (read only): `X:/X/KIFF/hoard/docs/SPEC.md`, `X:/X/KIFF/paparazzi/docs/SPEC.md`,
  `X:/X/KIFF/postarella/docs/SPEC.md`, this repo's `docs/SPEC.md` and
  `docs/roadmap/usage.md` (commit e86ad13), `X:/X/KIFF/kiff-ui/README.md`,
  `X:/X/KIFF/BetterWatchLater/manifest.json`, Void 1.13.0 docs in `hoard/node_modules/void/docs`.
- Sundo: [home](https://sundo.gs/), [agents.md](https://sundo.gs/agents.md),
  [core](https://sundo.gs/docs/core.md), [analytics app](https://sundo.gs/docs/apps/analytics.md),
  [pricing](https://sundo.gs/pricing), [free licence](https://sundo.gs/account/license.md),
  [commercial licence](https://sundo.gs/account/license/commercial.md),
  [privacy](https://sundo.gs/legal/privacy.md), [about](https://sundo.gs/about.md),
  [support repo](https://github.com/sundoggs/support).
- Traks: [repo and README](https://github.com/shivamanupadi/traks), [docs](https://traks.dev/docs)
  (read through the site's search endpoint, since pages render in JavaScript),
  [npm @traks/cli](https://www.npmjs.com/package/@traks/cli).
- Cloudflare: [Analytics Engine pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/),
  [limits](https://developers.cloudflare.com/analytics/analytics-engine/limits/),
  [Workers observability](https://developers.cloudflare.com/workers/observability/),
  [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/),
  [observability pricing](https://developers.cloudflare.com/observability/pricing/),
  [OpenTelemetry export](https://developers.cloudflare.com/workers/observability/opentelemetry-export/),
  [Web Analytics](https://developers.cloudflare.com/web-analytics/),
  [Basin changelog](https://developers.cloudflare.com/changelog/product/basin/),
  [Basin Pipelines changelog](https://developers.cloudflare.com/changelog/product/basin-pipelines/),
  [R2 SQL pricing](https://developers.cloudflare.com/changelog/post/2026-05-11-r2-sql-pricing-announced/),
  [GraphQL Analytics API](https://developers.cloudflare.com/analytics/graphql-api/).
