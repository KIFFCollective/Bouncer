# Install the packed packages in an npm project

Use this before the first npm release, when an app must depend on Bouncer without a
registry. The app commits the two tarballs under `vendor/` and depends on them with
`file:` (Paparazzi P0, B7). Do not publish anything.

Both packages are needed. `kit` depends on `core` at the same version (`0.0.0` today,
`workspace:*` in this repo). npm resolves that dependency to the vendored `core` tarball
when the app declares both `file:` dependencies.

## 1. Pack the tarballs

Run from the root of this repository, on the commit the app should pin:

```sh
mkdir -p vendor
pnpm --filter @kiffcollective/bouncer-core pack --pack-destination vendor
pnpm --filter @kiffcollective/bouncer-kit pack --pack-destination vendor
```

Each package has a `prepack` script that runs `vp pack`, so the tarball always contains
the built `dist/` output even on a clean checkout. `pnpm pack` applies `publishConfig`
(so `exports` points at `dist/`) and rewrites `workspace:*` to a concrete version.

The result is two files such as:

```text
vendor/kiffcollective-bouncer-core-0.0.0.tgz
vendor/kiffcollective-bouncer-kit-0.0.0.tgz
```

## 2. Depend on them in the app

Add both files to the app's `package.json`. The paths are relative to that
`package.json`:

```json
{
  "dependencies": {
    "@kiffcollective/bouncer-core": "file:vendor/kiffcollective-bouncer-core-0.0.0.tgz",
    "@kiffcollective/bouncer-kit": "file:vendor/kiffcollective-bouncer-kit-0.0.0.tgz"
  }
}
```

Then install:

```sh
npm install
```

`kit`'s own dependency on `@kiffcollective/bouncer-core@0.0.0` is satisfied by the
top-level `file:` entry. The tarball names change with the package version, so update
the two `file:` paths when the pinned commit has a different version.

## 3. Check the install

```sh
node --input-type=module -e "import { permissionCatalog } from '@kiffcollective/bouncer-core'; import { createKit } from '@kiffcollective/bouncer-kit'; console.log(Object.keys(permissionCatalog), typeof createKit)"
```

It should print the catalog resources (including `textures`) and `function`. To check
from a throwaway project instead, do steps 1 and 2 in a directory outside this
repository, for example under `X:/X/KIFF/.scratch/`, and delete it afterwards.

## When a new version is needed

Re-run step 1 at the new pinned commit, replace the tarballs in `vendor/`, and update
the two `file:` paths if the version changed. Swap the `file:` dependencies for npm
versions once the packages are published (M5).
