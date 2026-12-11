# Releasing `core` and `kit`

`@kiffcollective/bouncer-core` and `@kiffcollective/bouncer-kit` share one version and one
git tag (SPEC 14). `.github/workflows/release.yml` publishes them by npm trusted
publishing: GitHub proves the workflow's identity to npm, so there is no npm token to
store. Version `0.1.0` is the exception: npm cannot trust a publisher for a package that
does not exist yet, so the operator publishes it by hand, once.

```mermaid
flowchart TB
  subgraph once["Once, by the operator"]
    A["1. GitHub environment npm"] --> B["2. Stage publish 0.1.0,<br/>approve with 2FA"]
    B --> C["3. npm package settings"]
  end
  subgraph each["Every later release"]
    D["Version PR merged"] --> E["Push tag vX.Y.Z"]
    E --> F["build job: check, build, pack<br/>(no publish rights)"]
    F --> G{"Reviewer approves<br/>environment npm"}
    G --> H["publish job: npm publish<br/>by OIDC, with provenance"]
  end
  C --> D
```

`0.1.0` has **no provenance**: npm only generates it on a cloud CI runner. Releases from
`0.1.1` on have it.

## 1. GitHub: create the `npm` environment

Do this before any `v*` tag is pushed. If the workflow runs first, GitHub creates the
environment with no protection at all.

1. Open <https://github.com/KIFFCollective/Bouncer/settings/environments>.
2. **New environment**, name `npm` (lower case), **Configure environment**.
3. Tick **Required reviewers**, add yourself. Leave **Prevent self-review** unticked, or
   you cannot approve a release whose tag you pushed.
4. Untick **Allow administrators to bypass configured protection rules**.
5. **Save protection rules**.
6. Under **Deployment branches and tags** choose **Selected branches and tags**, then
   **Add deployment branch or tag rule**, ref type **Tag**, pattern `v*`.
7. Add no secrets and no variables.

Also recommended, so that only you can create release tags: **Settings**, **Rules**,
**Rulesets**, **New ruleset**, **New tag ruleset**. Name `release tags`, enforcement
**Active**, add yourself (or the admin role) to the bypass list, target tags by pattern
`v*`, tick **Restrict creations**, **Restrict updates** and **Restrict deletions**.

## 2. First publish of `0.1.0` (once, from your machine)

You need Node 24 or later, pnpm, npm 11.15.0 or later, publish rights in the
`@kiffcollective` npm org and 2FA on your npm account. Run these after the release setup
PR is merged, in a fresh clone so nothing local ends up in a package. They work in
PowerShell and in bash.

```sh
npm install -g npm@^11.15
npm --version

git clone https://github.com/KIFFCollective/Bouncer.git bouncer-release
cd bouncer-release
git log -1 --oneline
pnpm install --frozen-lockfile
pnpm check

cd packages/core
pnpm pack --pack-destination ../../tarballs
cd ../kit
pnpm pack --pack-destination ../../tarballs
cd ../..
```

Use `pnpm pack`, not `npm pack`: only pnpm swaps in the built `exports`, replaces
`workspace:*` with the version and adds `LICENSE.md`. Look at what will ship:

```sh
npm pack --dry-run ./tarballs/kiffcollective-bouncer-core-0.1.0.tgz
npm pack --dry-run ./tarballs/kiffcollective-bouncer-kit-0.1.0.tgz
```

`core` holds `LICENSE.md`, `README.md`, `package.json`, `manifest.schema.json` and
`dist/index.*`. `kit` holds `LICENSE.md`, `README.md`, `package.json`, `dist/index.*` and
`dist/usage.*`. Stop if there is anything else.

Stage both. Keep the `./` in the path, or npm reads it as a GitHub repository name.

```sh
npm login
npm whoami
npm stage publish ./tarballs/kiffcollective-bouncer-core-0.1.0.tgz --access public
npm stage publish ./tarballs/kiffcollective-bouncer-kit-0.1.0.tgz --access public
```

Staging a new name creates a public placeholder version `0.0.0-stage`. `0.1.0` stays
hidden until you approve it. Review, then approve `core` first, because `kit` depends on
it. `approve` asks for 2FA.

```sh
npm stage list
npm stage view <core-stage-id>
npm stage view <kit-stage-id>
npm stage approve <core-stage-id>
npm stage approve <kit-stage-id>

npm view @kiffcollective/bouncer-core versions
npm view @kiffcollective/bouncer-kit versions
```

If something is wrong, `npm stage reject <stage-id>` (2FA), fix it and stage again. After
approval a version can never be published again.

Do not push a `v0.1.0` tag before both are approved. Pushing it afterwards is optional: the
workflow sees the version on npm and publishes nothing.

## 3. npm: package settings

Do this for **both** packages.

**Publishing access** can be set straight away. On npmjs.com open the package,
**Settings**, **Publishing access**, choose **Require two-factor authentication and
disallow tokens**, save. Trusted publishing keeps working.

**Trusted publisher**: set it only when you are ready to release, because a new one expires
unless it publishes successfully within 2 days. npm does not check the values when you save
them, and names are case sensitive.

On npmjs.com: package, **Settings**, **Trusted publishing**, **GitHub Actions**:

| Field                | Value                |
| -------------------- | -------------------- |
| Organization or user | `KIFFCollective`     |
| Repository           | `Bouncer`            |
| Workflow filename    | `release.yml`        |
| Environment name     | `npm`                |
| Allowed actions      | allow `npm publish`  |

`npm publish` is not allowed by default. Without it the workflow is refused.

The same from the command line:

```sh
npm trust github @kiffcollective/bouncer-core --file release.yml --repo KIFFCollective/Bouncer --env npm --allow-publish
npm trust github @kiffcollective/bouncer-kit --file release.yml --repo KIFFCollective/Bouncer --env npm --allow-publish
npm trust list @kiffcollective/bouncer-core
npm trust list @kiffcollective/bouncer-kit
```

## 4. Every later release

1. A PR sets the same new `version` in `packages/core/package.json` and
   `packages/kit/package.json`. Merge it.
2. Tag the merge commit and push the tag:

   ```sh
   git fetch origin
   git tag v0.1.1 origin/main
   git push origin v0.1.1
   ```

3. Open the **Release** run under **Actions**. When `build` is green, check the file list
   in its **Pack** step, then **Review deployments**, tick `npm`, **Approve and deploy**.
4. Check that both package pages on npmjs.com show the new version and its provenance.

The workflow refuses a tag that is not on `main`, does not match both versions or is a
pre-release. If publishing fails half way, use **Re-run failed jobs**: versions already on
npm are skipped.

## Sources

Read on 2026-12-10:
[trusted publishing](https://docs.npmjs.com/trusted-publishers),
[staged publishing](https://docs.npmjs.com/staged-publishing),
[provenance](https://docs.npmjs.com/generating-provenance-statements),
[`npm stage`](https://docs.npmjs.com/cli/v11/commands/npm-stage),
[`npm trust`](https://docs.npmjs.com/cli/v11/commands/npm-trust).
