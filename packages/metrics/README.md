# @kiffcollective/bouncer-metrics

**Metrics are off unless you turn them on.** With no configuration this package records
nothing, makes no network call and needs no Cloudflare resource. No KIFF endpoint exists in
it: what you turn on writes only to your own account.

No runtime dependencies. ESM only. The package name is not final and it is not published
to npm.

## The two switches

`console` needs only the first. `analytics-engine` needs both.

1. The variable `KIFF_METRICS` names the provider.
2. The provider's resource exists.

| `KIFF_METRICS`     | Resource                           | Where data goes               |
| ------------------ | ---------------------------------- | ----------------------------- |
| unset or `off`     | none                               | nowhere                       |
| `console`          | none                               | the log, for local use        |
| `analytics-engine` | Analytics Engine binding `METRICS` | your Analytics Engine dataset |

A provider without its resource, or an unknown provider, records nothing and sets
`sink.problem`. Show that on your health route.

To use Analytics Engine, enable it on your Cloudflare account, then add the binding in your
own deployment's `void.config.ts`, never in the committed default (a deploy fails with code
10089 on an account without it):

```ts
cloudflare: {
  analytics_engine_datasets: [{ binding: "METRICS", dataset: "my_app_events" }],
},
```

```sh
void secret put KIFF_METRICS   # value: analytics-engine
```

## Use

```ts
import { createMetrics, defineCatalog } from "@kiffcollective/bouncer-metrics";

export const catalog = defineCatalog({
  job_finished: { props: ["status", "format"], value: "duration_ms" },
});

const metrics = createMetrics(env, catalog, { consent: "unknown" });
metrics.record({ name: "job_finished", props: { status: "ok", format: "png" }, value: 812 });
ctx.waitUntil(metrics.flush());
```

- Only `consent: "granted"`, `"unknown"` or no consent records anything. Every other value
  records nothing. Reading `Sec-GPC`, `DNT` or an account setting and passing the answer is
  the app's job.
- Only declared events and props are kept. Never declare free text, ids, emails, IP
  addresses, file names or content.
- `createMetrics` does not record an event whose definition has a refused name, and sets
  `sink.problem`. It does the same, without throwing, for a catalog that does not match the
  types.
- **The name rule reads names only.** It cannot see what a value holds, so never pass an id,
  a secret or anything a person typed as a value. Names are split at camelCase and
  punctuation.

  | Where                 | Refused                                                                                                                                                                              |
  | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | event, prop and value | id, email, IP, user, account, organization, session, principal, ledger and idempotency words (`userId`, `session_count`), and four digits in a row                                   |
  | prop and value only   | people (member, owner, customer, a first or nick name, a file name, phone, address, birth date) and secrets (`sub`, `sid`, `jti`, `token`, `password`, `secret`, `apiKey`, `cookie`) |

  A prop or value name ending in `count`, `kind`, `type`, `method`, `status`, `result` or
  `length` describes the thing, so `token_count` and `owner_type` pass the second row. Event
  names skip that row, so `password_reset` is fine.

- **What still passes:** any word not listed, such as `name`, `key`, `handle` or `login`,
  and run-together ids outside the lists, such as `jobid`.
- A string prop over 96 bytes is dropped. An event takes at most 20 props.
- Pass `strict: true` in your tests: `createMetrics` throws on a catalog that breaks the
  rules and `record` throws on anything outside it, even while metrics are off. Without it
  the event or prop is dropped, and nothing throws.
- **At most 250 data points per invocation.** Analytics Engine drops the rest without
  saying so, and this package does not count them. Make one sink per invocation and do not
  record inside unbounded loops.
- `console` is for local use. Set on a deployed Worker, it sends events to Workers Logs
  (kept 7 days) instead of a dataset.
- In Analytics Engine the event name is `index1`, props are `blob1` onwards in catalog
  order, and the value is `double1`. Append new props at the end of a list.
- Analytics Engine samples at high volume, so count with `SUM(_sample_interval)`, not
  `COUNT()`.
- For separate product and operational datasets, bind two datasets and give each sink its
  own catalog:
  `createMetrics({ KIFF_METRICS: env.KIFF_METRICS, METRICS: env.METRICS_OPS }, opsCatalog)`.
- Billing usage does not go through this package.

## CI checks to copy into your app

1. Run the whole test suite with `KIFF_METRICS` unset and outbound fetch blocked. Copy
   [`test/block-network.ts`](https://github.com/KIFFCollective/Bouncer/blob/main/packages/metrics/test/block-network.ts)
   from the repository (the package does not ship it): it counts calls, so a swallowed error
   still fails the test.
2. The committed `void.config.ts` declares no `analytics_engine_datasets` and no collector
   URL.
3. After the build, no collector host appears in the Worker or client bundle.
4. With metrics off, rendered HTML has no tracker `<script>` and the CSP names no collector
   host.

For 2 and 3, from the app's directory after `build` (Void writes its build to
`.cloudflare/output`; a missing directory must fail the check, not pass it):

```sh
if grep -nE 'analytics_engine_datasets|KIFF_METRICS_ENDPOINT' void.config.ts; then exit 1; fi
test -d .cloudflare/output
if grep -rnE --exclude='*.map' 'cloudflareinsights\.com|plausible\.io' .cloudflare/output; then exit 1; fi
```

Add your own collector's host to the pattern if you use one. Check 4 is a test in your app.

## License

MIT
