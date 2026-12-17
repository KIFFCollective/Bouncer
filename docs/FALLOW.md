# Fallow (dead code, duplication, complexity)

CI runs `npx fallow@3.58.0` as a ratchet. It fails only on findings that are not in the
committed baselines in `fallow-baselines/`. Existing findings do not fail the build.

Config: `.fallowrc.json`. Fallow has no Void plugin, so the Void entry points (`apps/*/routes/`,
`pages/`, `crons/`, `env.ts`, `db/schema.ts`) are listed as `entry`,
and each app's `scripts/` as `supportEntry`. The path aliases come from each app's `.void/tsconfig.json`,
so run `pnpm -r --filter "./apps/*" exec void prepare` before fallow.

```sh
npx fallow@3.58.0 --quiet
```

After fixing old findings, shrink the baselines. Do not regenerate them to hide a new
finding; fix it or suppress it with a `// fallow-ignore-next-line <issue-type>` comment.

```sh
npx fallow@3.58.0 dead-code --no-baseline --save-baseline fallow-baselines/dead-code.json
npx fallow@3.58.0 dupes --no-baseline --save-baseline fallow-baselines/dupes.json
npx fallow@3.58.0 health --no-baseline --save-baseline fallow-baselines/health.json
```
