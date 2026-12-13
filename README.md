# Bouncer

Shared auth for apps on KIFF's Full Stack Cloudflare stack. One auth server owns
identity. Every app uses a small kit that turns a session cookie, API key or OAuth
Bearer token into the same `Principal`, then asks `can()`.

**Status:** pre-release, run by a small volunteer team. `@kiffcollective/bouncer-core` and
`@kiffcollective/bouncer-kit` 0.1.0 are on npm. Until 1.0.0, minor versions may break
things. The three apps are templates that you copy and deploy yourself.

![Bouncer overview: outside identity providers, the auth server, its credentials and the apps](image.png)

## Packages

| Package                        | What it is                                       |
| ------------------------------ | ------------------------------------------------ |
| `@kiffcollective/bouncer-core` | Types, permission manifest format and merge, claim names |
| `@kiffcollective/bouncer-kit`  | `verify()`, `can()`, Hono middleware             |
| `packages/metrics`             | Opt-in metrics, off by default (not published)   |
| `apps/auth-server`             | Template auth server (Void + Better Auth + D1)   |
| `apps/demo-app`                | Example app using the kit                        |
| `apps/billing-server`          | Template billing server: plans and usage (D31)   |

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

## Make it yours

The auth server's pages use the [KIFF UI kit](https://github.com/KIFFCollective/kiff-ui).
Change the name in `apps/auth-server/client/brand.ts` and the colours in
`apps/auth-server/client/theme.css`. The kit is AGPL-3.0-or-later, unlike the rest of this
repository (MIT), so check that its terms suit you before you deploy the pages.

## Deploy

You need a Cloudflare account. The apps run on Workers with D1.

The committed `void.lock.json` files and the `routes` in `void.config.ts` belong to the
KIFF Collective deployment. Before your first deploy, in each app you deploy:

1. Delete `void.lock.json`.
2. In `void.config.ts`, replace the `routes` domain with your own, or remove `routes`.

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

## Docs

- `docs/SPEC.md`: what this is and how it works
- `docs/roadmap/v1.md`: milestones
- `docs/TECH_STACK.md`: the shared stack
- `CONTRIBUTING.md`: how to build and test
- `SECURITY.md`: how to report a vulnerability

## License

MIT. See `LICENSE.md`.
