# Roadmap: metrics package

Accepted by the operator 2026-12-09. Not part of v1. S1 is built but not done: see
its open box. S2 and later are not started.
Contract: `docs/SPEC.md` section 19 and decisions D40 to D48. Research:
`docs/research/analytics-and-metrics.md`.

The package is opt-in: with no configuration it does nothing, makes no network calls and
needs no Cloudflare resources. Self-hosted copies of KIFF products never report to KIFF
(D40). Billing usage stays in the usage ledger (SPEC 18) and never goes through this
package (D47).

## S0: Plan

- [x] Research report (`docs/research/analytics-and-metrics.md`)
- [x] Operator accepts the section 9 recommendations (2026-12-09)
- [x] SPEC section 19 and D40 to D48 written

## S1: The package

Value: one switch for every KIFF app, off by default, with proof that nothing is sent
when off. Effort: about 3 to 4 days. Running cost: $0.

- [x] `packages/metrics`, `@kiffcollective/bouncer-metrics` (name open), MIT, no
      dependencies, imports neither `core` nor `kit` (D44)
- [x] `MetricsSink` interface, `noopSink`, `createMetrics(env, catalog, { consent })`
- [ ] Sinks: `console` (local development), `analytics-engine` (binding `METRICS`). Built and
      tested against a stand-in binding; no write to real Analytics Engine yet
- [x] `defineCatalog`: declared events and allowlisted props only; undeclared ones throw in
      tests and are dropped in production
- [x] Tests: no-op with an empty env; disabled sink on each misconfiguration; `consent:
      "denied"` gives the no-op; whole suite with outbound fetch blocked; catalog rules
- [x] README: "Metrics are off unless you turn them on", the two switches, and the CI
      checks an app should copy (no binding or collector URL in the committed
      `void.config.ts`, no collector host in built bundles, no tracker tag in rendered HTML
      when off)

Done when: an app with no `KIFF_METRICS` makes no outbound call in its full test suite,
and with the variable and binding set it writes a data point to Analytics Engine.

## S2: First app (Paparazzi, KIFF-run)

Value: answers which formats matter and whether sandboxes run short. Effort: about 2
days, in the Paparazzi repo. Cost: inside Workers Paid.

- [ ] Product catalog (`job_finished`, `job_rejected_cost`) and ops catalog (`queue_wait`)
      in separate datasets (D47)
- [ ] One saved Analytics Engine SQL query per question in the research, section 5
- [ ] Sandbox seconds stay a billing meter (SPEC 18), not a metrics event

## S3: Web pages (KIFF-run)

Value: page views on KIFF-run pages with nothing to deploy. Effort: about 1 day. Cost: $0.

- [ ] Cloudflare Web Analytics through a kiff-ui component that renders only when the app
      passes a config (D42), with the collector host added to CSP only in that case
- [ ] Skip the tag when the browser sends `Sec-GPC: 1` or `DNT: 1` (D45)

## S4: Other apps

Effort: about 1 day per app, in each app's repo. Cost: $0 for self-hosters.

- [ ] Hoard (`lfs_batch`, `gc_run`), Bouncer auth server (`login`, `verify`), Postarella
      (`delivery_finished`, `post_scheduled`, `connection_setup`), behind the same switch
- [ ] Each README states that metrics are off unless the deployer turns them on
- [ ] Better Watch Later gets nothing (D48)

## S5 (optional): Traks trial

Only if Web Analytics is not enough (custom events, goals, funnels or MCP access).
Effort: about 2 to 3 days. Cost: about $5 a month for Workers Paid on a separate account.

- [ ] Deploy Traks from a pinned commit with wrangler into a separate Cloudflare account,
      not through the traks.dev wizard (D43)
- [ ] `plausible` sink: batched Plausible Events API posts from `flush()`
- [ ] Check what the research left unverified: retention, privacy wording, whether the
      instance calls traks.dev for updates, and how server-side senders pass the site
      domain check

## Later

- An OpenTelemetry export of logs and traces if 7 days of Workers Logs is not enough.
- Any report from self-hosted copies to KIFF needs a new operator decision first (D40).
