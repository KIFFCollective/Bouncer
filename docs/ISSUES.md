# Issues

Upstream bugs being tracked. One section per issue: link, what it breaks here, the
workaround, and when to remove it.

## void#661: no public accessor for the auth instance

- Breaks: routes that need the Better Auth instance must read `c.get("__voidAuth")`.
- Workaround: one wrapper file with a loud error (TECH_STACK 8.1, 9.6).
- Remove when: Void ships a public accessor. Recheck on every Void upgrade.

## Void has no documented inspector port setting

- Breaks: two Void apps under `vp dev` at once race for Worker inspector port 9230 and
  one crashes with `EADDRINUSE`.
- Workaround: `process.env.VOID_INSPECTOR_PORT ??= "<port>"` in each app's
  `vite.config.ts`. Found in Void 1.4.0's `dist/index.mjs`; not in its docs.
- Remove when: Void documents a config option for it. Recheck on every Void upgrade.
- Upstream issue: not filed yet.

## `void prepare` fails on a clean checkout of an app with `auth.ts`

- Breaks: `pnpm install` in CI. `void prepare` (the app's `postinstall`) loads `auth.ts`
  before it writes `.void/tsconfig.json`. Loading reads the app's `tsconfig.json`, which
  extends that missing file, so it stops with "Tsconfig not found". Local installs pass
  only because `.void/` already exists. Seen in Void 1.4.0 (`dist/prepare-*.mjs`).
- Workaround: `apps/auth-server/scripts/ensure-void-tsconfig.mjs` writes an empty
  placeholder before `void prepare`, which then replaces it.
- Remove when: `void prepare` writes the tsconfig before loading `auth.ts`. Test with a
  fresh clone on every Void upgrade.
- Upstream issue: not filed yet.

## `void domain add` does not update `void.config.ts`

- Breaks: deploys. The command adds the Custom Domain on Cloudflare and records it in
  `void.lock.json`, but leaves an explicit `routes: []` in `void.config.ts` unchanged. The
  next `void deploy` publishes the config's routes and would drop the domain. Its docs say
  it adds the route to the config. Seen in Void 1.4.0.
- Workaround: list each custom domain under `cloudflare.routes` in `void.config.ts`
  (`{ pattern: "auth.kiff.website", custom_domain: true }`).
- Remove when: `void domain add` edits `void.config.ts`. Recheck on every Void upgrade.
- Upstream issue: not filed yet.
