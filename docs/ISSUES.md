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
