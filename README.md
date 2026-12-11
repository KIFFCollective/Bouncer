# Bouncer

Shared auth for apps on KIFF's Full Stack Cloudflare stack. One auth server owns
identity. Every app uses a small kit that turns a session cookie, API key or OAuth
Bearer token into the same `Principal`, then asks `can()`.

Status: pre-release. Nothing is published yet.

![alt text](image.png)


## Packages

| Package                        | What it is                                       |
| ------------------------------ | ------------------------------------------------ |
| `@kiffcollective/bouncer-core` | Types, permission catalog, role map, claim names |
| `@kiffcollective/bouncer-kit`  | `verify()`, `can()`, Hono middleware             |
| `apps/auth-server`             | Template auth server (Void + Better Auth + D1)   |
| `apps/demo-app`                | Example app using the kit                        |
| `apps/billing-server`          | Template billing server: plans and usage (D31)   |

## Docs

- `docs/SPEC.md`: what this is and how it works
- `docs/roadmap/v1.md`: milestones
- `docs/TECH_STACK.md`: the shared stack
- `docs/guides/install-packed-packages.md`: use the packages from tarballs before release

## License

MIT. See `LICENSE.md`.
