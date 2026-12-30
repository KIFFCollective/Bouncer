# Bouncer

Shared auth for apps on KIFF's Full Stack Cloudflare stack. One auth server owns
identity. Every app uses a small kit that turns a session cookie, API key or OAuth
Bearer token into the same `Principal`, then asks `can()`.

Home page: https://bouncer.kiff.website

**Status:** pre-release, run by a small volunteer team. `@kiffcollective/bouncer-core` and
`@kiffcollective/bouncer-kit` 0.1.0 are on npm. Until 1.0.0, minor versions may break
things. The auth server, demo app and billing server are templates that you copy and deploy
yourself. The landing app is this project's home page, not a template.

![Bouncer overview: outside identity providers, the auth server, its credentials and the apps](image.png)

## Packages

| Package                        | What it is                                       |
| ------------------------------ | ------------------------------------------------ |
| `@kiffcollective/bouncer-core` | Types, permission manifest format and merge, claim names |
| `@kiffcollective/bouncer-kit`  | `verify()`, `can()`, Hono middleware             |
| `apps/auth-server`             | Template auth server (Void + Better Auth + D1)   |
| `apps/demo-app`                | Example app using the kit                        |
| `apps/billing-server`          | Template billing server: plans and usage (D31)   |
| `apps/landing`                 | This project's home page at bouncer.kiff.website (not a template) |

Opt-in metrics for KIFF apps are a separate package in
[KIFFCollective/kiff-metrics](https://github.com/KIFFCollective/kiff-metrics).

## Run it locally

You need Node.js 24.22+ or 26.12+ and pnpm. No cloud account is needed.

```sh
pnpm install
pnpm check
```

Create `apps/auth-server/.env`, using your own setup token of at least 32 characters
(`openssl rand -base64 32`):

```sh
AUTH_BOOTSTRAP_EMAIL=owner@example.com
AUTH_SETUP_TOKEN=<your setup token>
AUTH_OAUTH_RESOURCES=demo=http://localhost:5181
```

Create `apps/demo-app/.env`:

```sh
BOUNCER_AUTH_URL=http://localhost:5180
BOUNCER_APP_URL=http://localhost:5181
```

Then start each app in its own terminal:

```sh
pnpm --filter auth-server dev
pnpm --filter demo-app dev
```

Open `http://localhost:5180/sign-up?setup` to create the administrator. The smoke tests in
`apps/*/scripts/` walk the main flows; each file's header says how to run it.

## Add Bouncer to an app

This adds login, API keys and roles to a Void app. The app gets no users table, no Better
Auth and no password handling. The example app is called `notes` and runs on port 5182.

You need:

- A Void app (native app mode) with `zod`, served by you.
- An auth server you can reach, and someone who can change and deploy it (step 3). For
  local work, "Run it locally" above starts one on `http://localhost:5180`.
- In production, the app and the auth server on custom domains under one parent domain,
  with `AUTH_COOKIE_DOMAIN` set on the auth server (see "Deploy"). Without this the
  session cookie never reaches the app.

### 1. Install the packages

```sh
pnpm add @kiffcollective/bouncer-kit@^0.1.0 @kiffcollective/bouncer-core@^0.1.0
```

`npm install` with the same names works too. Both packages are ESM only.

`0.1.0` was published by hand and has no npm provenance. Releases after it are built in
CI and will have it. Until `1.0.0` a new minor version may break things, and `^0.1.0`
will not move you to `0.2.0`.

### 2. Declare the app's permissions

Add `bouncer.permissions.json` at the root of the app:

```json
{
  "$schema": "https://unpkg.com/@kiffcollective/bouncer-core/manifest.schema.json",
  "app": "notes",
  "name": "Notes",
  "resources": {
    "notes": {
      "description": "Short text notes.",
      "actions": {
        "read": "Read notes.",
        "write": "Add and change notes."
      }
    }
  },
  "roles": {
    "owner": ["notes:read", "notes:write"],
    "admin": ["notes:read", "notes:write"],
    "member": ["notes:read"]
  }
}
```

The only roles are `owner`, `admin` and `member`. A resource name must be unique across
every app on the auth server. Check the file before you send it; no output means it is
valid:

```sh
node --input-type=module -e 'import { readFileSync } from "node:fs"; import { parseManifest } from "@kiffcollective/bouncer-core"; parseManifest(JSON.parse(readFileSync("bouncer.permissions.json", "utf8")), "bouncer.permissions.json");'
```

### 3. Have the auth server accept the app

This is a reviewed change to the auth server, not to your app.

1. Copy the file to `apps/auth-server/permissions/notes.json`.
2. In `apps/auth-server/server/permissions.ts`, import it and list it:

   ```ts
   import notes from "../permissions/notes.json" with { type: "json" };
   ```

   ```ts
     { source: "notes.json", value: notes },
   ```

3. Update the auth server tests. `permissions.test.ts`, `principal.test.ts`,
   `token-claims.test.ts` and `api-keys.test.ts` in `apps/auth-server/test/` list the
   permissions by name, so `pnpm check` fails until you add the new ones.
4. So that the app accepts OAuth access tokens, add `notes=<app origin>` to
   `AUTH_OAUTH_RESOURCES`, separated from the other entries by a comma. Locally, in
   `apps/auth-server/.env`:

   ```sh
   AUTH_OAUTH_RESOURCES=demo=http://localhost:5181,notes=http://localhost:5182
   ```

   Sessions and API keys do not need this.

5. Deploy the auth server, or restart it locally.

### 4. Configure the app

Add the two settings to `env.ts`:

```ts
import { defineEnv, url } from "void/env";

export default defineEnv({
  /** The auth server, for example `https://auth.example.com`. */
  BOUNCER_AUTH_URL: url(),
  /** This app's own origin. It is also its token audience. */
  BOUNCER_APP_URL: url(),
});
```

Locally, put them in the app's `.env`:

```sh
BOUNCER_AUTH_URL=http://localhost:5180
BOUNCER_APP_URL=http://localhost:5182
```

In production, set each with `pnpm exec void secret put <NAME>`.

Give the app a fixed dev port in `vite.config.ts`, as `apps/demo-app/vite.config.ts` does.
Two Void dev servers also need different inspector ports:

```ts
process.env.VOID_INSPECTOR_PORT ??= "9242";
```

```ts
  server: { port: 5182, strictPort: true },
```

Create one kit for the app in `server/kit.ts`:

```ts
import { createKit, type Kit, type PermissionMiddleware } from "@kiffcollective/bouncer-kit";
import { env } from "void/env";

let kit: Kit | null = null;

// Created on first use, because env values can only be read inside a request.
export function getKit(): Kit {
  if (kit === null) {
    const authUrl = new URL(env.BOUNCER_AUTH_URL).origin;
    kit = createKit({
      authUrl,
      issuer: authUrl,
      audience: new URL(env.BOUNCER_APP_URL).origin,
    });
  }
  return kit;
}

// Route files load before any request, so the kit is looked up when the middleware runs.
export function requirePermission(resource: string, action: string): PermissionMiddleware {
  return (c, next) => getKit().requirePermission(resource, action)(c, next);
}
```

### 5. Protect routes

`routes/api/notes.ts`:

```ts
import { defineHandler } from "void";
import { getKit, requirePermission } from "../../server/kit.ts";

export const GET = defineHandler(requirePermission("notes", "read"), async (c) => {
  const principal = await getKit().verify(c.req.raw);
  return { orgId: principal?.orgId ?? null };
});

export const POST = defineHandler(requirePermission("notes", "write"), async (c) => {
  const principal = await getKit().verify(c.req.raw);
  return { saved: true, by: principal?.id ?? null };
});
```

The middleware answers 401, 403, 429 or 503 with `{ "error": "<code>" }`. The second
`verify()` call reuses the first result.

Key your data on `principal.id` and scope it by `principal.orgId`. A permission says what
someone may do in their organization, not which rows are theirs. `orgId` is null for
machine tokens, and for a person with no organization chosen.

### 6. Protect pages

Pages use `authenticate()` in loaders and `verify()` with `can()` in actions.
`pages/index.server.ts`:

```ts
import { defineHandler, type InferProps } from "void";
import { env } from "void/env";
import { ValidationError } from "void/handler";
import { z } from "zod";
import { getKit } from "../server/kit.ts";

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const kit = getKit();
  const { principal, error } = await kit.authenticate(c.req.raw);
  return {
    principal,
    error,
    canRead: kit.can(principal, "notes", "read"),
    loginUrl: new URL("/login", env.BOUNCER_AUTH_URL).href,
  };
});

export const actions = {
  save: defineHandler.withValidator({
    body: z.object({ note: z.string().trim().min(1).max(200) }),
  })(async (c, { body }) => {
    const kit = getKit();
    if (!kit.can(await kit.verify(c.req.raw), "notes", "write")) {
      throw new ValidationError({ note: "You need the notes:write permission." });
    }
    return { saved: body.note };
  }),
};
```

In `pages/index.svelte`, link to `loginUrl` when `principal` is null. The auth server does
not send the person back to your app after sign-in; they return themselves.

You do not add CSRF protection. For cookie requests other than `GET`, `HEAD` and
`OPTIONS`, the kit checks `Origin`. To accept writes from another origin, list it in
`allowedOrigins` in `createKit`.

### 7. Try it

Start the auth server and the app. Sign in on the auth server, then open the app. Roles come
from an organization: the administrator creates one on the account page and invites others
to it. A person in one organization acts in it. A person in several has no permissions
until one is active, and the account page cannot switch it yet.

- **Browser session:** nothing more to do.
- **API key:** create one on `<auth server>/keys` with the `notes` permissions, then send
  `Authorization: Bearer bnc_…`.
- **OAuth access token:** register a client on `<auth server>/clients` and ask for a token
  with `resource=<app origin>`. Without `resource` the token is opaque and the kit refuses
  it.

## Make it yours

The auth server's pages use the [KIFF UI kit](https://github.com/KIFFCollective/kiff-ui).
Change the name in `apps/auth-server/client/brand.ts` and the colours in
`apps/auth-server/client/theme.css`. The kit is AGPL-3.0-or-later, unlike the rest of this
repository (MIT), so check that its terms suit you before you deploy the pages.

## Deploy

You need a Cloudflare account. The apps run on Workers with D1.

The committed `void.lock.json` files and the `routes` in `void.config.ts` of the template
apps (`auth-server`, `demo-app`, `billing-server`) belong to the KIFF Collective deployment.
Before your first deploy, in each template app you deploy:

1. Delete `void.lock.json`.
2. In `void.config.ts`, replace the `routes` domain with your own, or remove `routes`.
   Replace `account_id` with your own Cloudflare account ID, or remove it.

The landing app is the project's own home page. Its `void.lock.json` is committed and is
meant to stay; you do not need to deploy a copy of it.

Then, from the app's folder (start with `apps/auth-server`):

```sh
pnpm exec void connect --platform cloudflare
pnpm run deploy
pnpm exec void secret put AUTH_BOOTSTRAP_EMAIL
pnpm exec void secret put AUTH_SETUP_TOKEN
```

Create the administrator at `<your URL>/sign-up?setup` straight away, then remove
`AUTH_SETUP_TOKEN`. Every other setting is described in `apps/auth-server/env.ts`. Apps
that share a session cookie need custom domains under one parent domain, set as
`AUTH_COOKIE_DOMAIN`; this does not work on `workers.dev`. For the billing server see
`docs/guides/billing-server.md`.

### Deploy from a new machine or CI

`auth-server` and `demo-app` need nothing copied by hand. `void.config.ts` names the account,
`void.lock.json` holds the Worker name, resource IDs and migration history, and the deploy
script names the platform. Do not run `void account login` or `void cloudflare login`. Set:

- `CLOUDFLARE_API_TOKEN`: a token that can edit Workers and D1 in the account.
- `CLOUDFLARE_WORKERS_SUBDOMAIN`: the account's `workers.dev` subdomain.

```sh
pnpm install --frozen-lockfile
cd apps/auth-server
pnpm run deploy
```

If a deploy changes `void.lock.json`, commit it.

`.github/workflows/deploy.yml` deploys `auth-server` on every push to `main`, after CI
passes. It reads both variables from the GitHub Environment `production` and skips the deploy
while `CLOUDFLARE_API_TOKEN` is not set. `demo-app` is still deployed by hand.

`void secret` takes no platform flag. Before using it on a new machine, run
`pnpm exec void connect --platform cloudflare` once in the app's folder. `pnpm run secrets`
chooses Cloudflare itself and does not need this.

## Docs

- `docs/SPEC.md`: what this is and how it works
- `docs/roadmap/v1.md`: milestones
- `docs/TECH_STACK.md`: the shared stack
- `CONTRIBUTING.md`: how to build and test
- `SECURITY.md`: how to report a vulnerability

## License

MIT. See `LICENSE.md`.
