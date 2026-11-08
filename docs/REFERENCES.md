# References

Docs and upstream issues behind the spec. Add the exact page when a VERIFY item is
checked.

## Stack

- Void guide: https://void.cloud/guide/ (version-matched copy in `node_modules/void/docs/`
  once installed)
- Better Auth: https://www.better-auth.com/docs
- pnpm workspaces: https://pnpm.io/workspaces
- jose: https://github.com/panva/jose
- Hono middleware: https://hono.dev/docs/guides/middleware

## Standards

- RFC 9068, JWT profile for OAuth 2.0 access tokens:
  https://www.rfc-editor.org/rfc/rfc9068
- Public Suffix List (why `workers.dev` cannot hold a shared cookie):
  https://publicsuffix.org/
- Fetch Metadata (`Sec-Fetch-Site`): https://www.w3.org/TR/fetch-metadata/

## Upstream issues

- void#661: no public accessor for the auth instance (`__voidAuth` wrapper).
