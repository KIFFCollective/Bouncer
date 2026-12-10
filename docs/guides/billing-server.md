# Billing server

`apps/billing-server` holds plans, balances and the usage ledger (SPEC 18). It uses the
`manual` provider: no money moves. It is optional; a company that meters nothing does not
deploy it.

## Deploy

An agent does not do these. They create a Worker and a D1 database and set secrets.

1. Edit `apps/billing-server/server/plans.ts`: your meters and plans. The `demo.*` ones
   are for the smoke test.
2. Add the custom domain to `void.config.ts` (`routes`, as in `apps/auth-server`). It must
   be on the shared cookie domain, for example `billing.company.com`.
3. On the auth server, add that origin to `AUTH_OAUTH_RESOURCES`, keeping the values that
   are there, and deploy the auth server from this version (it adds the `billing:*` and
   `usage:write` scopes).
4. Set `BOUNCER_AUTH_URL` and `BOUNCER_APP_URL` with `void secret put`, then run
   `pnpm run deploy` in `apps/billing-server`.
5. Open the billing server while signed in. It shows your user id. Put it in
   `BILLING_OPERATOR_IDS` (several ids are separated by commas).
6. Check that the cron runs every minute (`void project logs`).

## Connect an app

1. On the auth server's clients page, create a machine client with the scope
   `usage:write` only and the billing server as its resource. One client per app.
2. On the billing server's page, register the client id to the app's name. The app may
   then use the meters named `<app>.<what>`, and no others.
3. The app gets a token with the `client_credentials` grant and
   `resource=<billing origin>`, and caches it until shortly before it expires.
4. Call the server with `@kiffcollective/bouncer-kit/usage`:

```ts
const usage = createUsageClient({ url: env.BOUNCER_BILLING_URL, token: machineToken });

const held = await usage.reserve(orgId, "app.seconds", 600, { key: jobId, ttl: 1200 });
if (!held.allowed) return refuse(held.reason); // HTTP 402, or 503 for billing_unavailable
try {
  await usage.commit(held.reservationId, await runJob());
} catch (error) {
  await usage.release(held.reservationId);
  throw error;
}
```

`commit` records at most the reservation plus 10%, so reserve an honest upper bound; it
returns what it recorded. Check the result of `commit`. `billing_unavailable` means try again later with the same
reservation, or the work goes uncharged once the reservation expires.

A registered client can use its app's meters for every organization, so keep its secret
safe. To cut it off at once, remove it on the billing server's page, then delete it on the
auth server.

## Local smoke test

The header of `apps/billing-server/scripts/smoke-u1.ts` has the steps.
