# A test identity for IndieAuth (M6 S4)

M6 S4 adds IndieAuth sign-in for allowlisted domains only (D28, SPEC 17). Unit tests mock
`fetch`, so they need no real server. The operator's end-to-end check on auth.kiff.website
does need a real IndieAuth identity: a profile URL whose page points at a working
IndieAuth server. This guide compares the ways to get one and sets up the recommended one.

Researched 2026-12-08. Sources are listed at the end.

## Short answer

There is no public "test user" we can simply borrow. indieauth.rocks acts as an IndieAuth
server for test profiles, but only for a tester who has already signed in with their own
working IndieAuth site. So we need our own identity first.

The cheapest working identity is a free static page that links to **IndieKey**
(indiekey.id), the hosted IndieAuth server from the author of the IndieAuth spec. It costs
nothing, takes about fifteen minutes, needs no server of our own, and IndieKey publishes
`indieauth-metadata` and uses PKCE, which is what SPEC 17 says S4 must handle. After S4
works, indieauth.rocks client tests can then exercise the failure cases.

## What S4 needs from a test identity

From SPEC 17 "Checked facts":

- Discovery through `rel="indieauth-metadata"` (Link header first, then HTML), with the
  older `rel="authorization_endpoint"` as a fallback.
- PKCE.
- An `iss` in the response that matches the metadata issuer, and a returned `me` that
  declares the same authorization server.
- A canonical profile URL: http or https, a path, no port, fragment, userinfo or IP
  address.

The identity should exercise the metadata path, since that is the current spec. The
fallback can be covered in unit tests with mocked pages.

## Options

| Option | What it is | Cost | Effort | Fit for S4 |
| ------ | ---------- | ---- | ------ | ---------- |
| IndieKey + a static page (recommended) | Hosted IndieAuth server. You sign up with a passkey, add your domain, and put one `<link>` tag on your home page | Free (no pricing shown on the site). The page can be free on Cloudflare Pages or a `kiff.website` subdomain | About 15 minutes | Good. Publishes `indieauth-metadata`, PKCE, current spec |
| indieauth.com | The original hosted service. You add `rel="me"` links to GitHub or email | Free | About 15 minutes | Poor. Its own page says it is being replaced by IndieLogin.com and IndieKey. No mention of metadata or `iss` |
| Micro.blog | A blogging service that acts as the IndieAuth server for your blog URL | Paid subscription (see micro.blog for current prices) | About 30 minutes | Poor. Its help page documents only the older `authorization_endpoint` and `token_endpoint` tags (2021) |
| selfauth (self-hosted) | A small PHP authorization endpoint | Needs PHP hosting, which Cloudflare Workers cannot run. A few pounds a month for a PHP host | 1 to 2 hours | Poor. Authorization endpoint only, no token endpoint; README says nothing about PKCE, metadata or `iss`; last release not dated |
| Indiekit with `@indiekit/endpoint-auth` (self-hosted) | A Node.js publishing server with an IndieAuth endpoint plugin | Needs a Node host (a small VM or container) | Half a day | Possible, but still in beta (1.0.0-beta.31) and its docs do not mention metadata, PKCE or `iss` |
| IndieKey self-hosted | The same IndieKey software on our own servers | PHP, MySQL and Redis to run and patch | A day or more | Good fit, but far more than a test needs |
| WordPress IndieAuth plugin, Drupal IndieWeb module, Taproot/IndieAuth | Add IndieAuth to a CMS, or a PHP library to build a server | Needs a CMS host, or writing a server | Half a day or more | Not worth it for a test |
| indieauth.rocks client tests | A test suite. "This site acts as the server, with a profile URL for each test that behaves in one specific way" | Free | Minutes, once S4 is deployed | Not a first identity: "Client runs belong to a signed-in tester. Sign in with your website first." Very useful after S4 works, for `iss`, PKCE, state and redirect checks |
| indielogin.com | A sign-in broker for apps (a client, not a server) | Free | Not applicable | Not usable as an identity's server |

## Recommendation

Use IndieKey with a static profile page on its own free hostname. Then, once S4 is
deployed, run the indieauth.rocks client tests against auth.kiff.website.

Where to host the page: a Cloudflare Pages site (`<name>.pages.dev`) is recommended over a
`kiff.website` subdomain. The Bouncer session cookie is scoped to `kiff.website`
(`AUTH_COOKIE_DOMAIN`), so every request to a `kiff.website` subdomain carries it. A
static page would never read it, but keeping test identities off the cookie domain costs
nothing. If a `kiff.website` name is preferred anyway, the steps are the same with a
custom domain.

## Setup steps

The examples use `bouncer-indie-test.pages.dev`. Pages names are first come first served;
if that one is taken, pick another and use it everywhere below.

### 1. Publish a placeholder profile page

1. On your computer, make a folder `indie-test` with one file, `index.html`:

   ```html
   <!doctype html>
   <html lang="en">
     <head>
       <meta charset="utf-8">
       <title>Bouncer IndieAuth test identity</title>
     </head>
     <body>
       <h1>Bouncer IndieAuth test identity</h1>
       <p>Used to test sign-in on auth.kiff.website. Not a real person.</p>
     </body>
   </html>
   ```

2. In the Cloudflare dashboard, open **Workers & Pages**, choose **Create**, then the
   **Pages** tab, then **Upload assets** (the wording may differ slightly). Name the
   project `bouncer-indie-test` and upload the `indie-test` folder.

   Or from a terminal: `pnpm dlx wrangler pages deploy indie-test --project-name bouncer-indie-test`.

3. Open https://bouncer-indie-test.pages.dev/.

   You should see the heading "Bouncer IndieAuth test identity".

### 2. Create an IndieKey account and add the domain

1. Open https://indiekey.id/ and create an account. It uses a passkey, so use a device or
   password manager the operator keeps. Store the passkey with the other Bouncer
   operator credentials.
2. Choose **Add a domain** and enter `https://bouncer-indie-test.pages.dev/`.

   You should see a tag to put on your home page, like:

   ```html
   <link rel="indieauth-metadata" href="https://indiekey.id/.well-known/oauth-authorization-server/s/SITE-ID">
   ```

   `SITE-ID` is unique to your account. Copy the whole tag exactly.

### 3. Add the tag to the page and verify

1. Paste the tag into `index.html`, inside `<head>`, below the `<title>` line.
2. Upload again (same project, a new deployment), or rerun the `wrangler pages deploy`
   command.
3. Open https://bouncer-indie-test.pages.dev/, view the page source (Ctrl+U), and check
   the tag is there.
4. Back on IndieKey, press **Verify**.

   You should see the domain marked as verified.

### 4. Check the identity works before S4

1. Open the metadata URL from the tag (the `href` value) in the browser.

   You should see JSON with an `issuer`, an `authorization_endpoint` and a
   `token_endpoint`, and `code_challenge_methods_supported` containing `S256`. Write the
   `issuer` value into `docs/DECISIONS.md` with the S4 work; S4 checks `iss` against it.
2. Open https://indieauth.rocks/sign-in and enter `https://bouncer-indie-test.pages.dev/`.

   You should be sent to IndieKey, asked for the passkey, and returned to indieauth.rocks
   signed in. This proves the identity works with an independent client. indieauth.rocks
   also has a "Check my login" troubleshooter if it fails.

### 5. After S4 is deployed

1. Put the allowlist below into auth.kiff.website's settings (the S4 work defines the
   setting's name).
2. Sign in to auth.kiff.website with `https://bouncer-indie-test.pages.dev/` through an
   invitation, sign in again, link it to another account, and unlink it, as was done for
   Bluesky in S3.
3. Optionally, still signed in to indieauth.rocks, open https://indieauth.rocks/client-tests
   and run the client tests against auth.kiff.website. They cover "Unregistered redirect
   URIs, code replay, wrong verifiers, `iss` and `state` handling", for example C302
   "Rejects a response without iss" and C303 "Rejects iss from another issuer". Those test
   profiles live on `indieauth.rocks`, so that host must be on the allowlist while the
   tests run. Remove it afterwards.

## What D28's allowlist would contain

D28 allowlists IndieAuth domains, empty by default. With this setup:

- Normal: `bouncer-indie-test.pages.dev` (the host of the profile URL, `me`).
- Only while running indieauth.rocks client tests: `indieauth.rocks`.

Note for S4: the allowlist is matched on the profile URL's host, not on the authorization
server. Every IndieKey user shares the `indiekey.id` server, so allowlisting the server
would let any IndieKey user in. SPEC 17's threat note applies: anyone can run an issuer,
so the allowlist and invitations are what keep strangers out.

## Sources

Read 2026-12-08.

- IndieAuth spec: https://indieauth.spec.indieweb.org/ and https://www.w3.org/TR/indieauth/
- indieauth.net (lists implementations and services): https://indieauth.net/
- indieauth.com (deprecation notice, pointing to IndieLogin.com and IndieKey): https://indieauth.com/
- IndieKey: https://indiekey.id/, https://indiekey.id/docs, https://indiekey.id/faq,
  https://indiekey.id/migrate, https://indiekey.id/history
- indieauth.rocks: https://indieauth.rocks/, https://indieauth.rocks/client-tests,
  https://indieauth.rocks/sign-in, https://indieauth.rocks/tests/C205
- indielogin.com: https://indielogin.com/
- Micro.blog IndieAuth help: https://help.micro.blog/t/indieauth/
- selfauth: https://github.com/Inklings-io/selfauth
- Indiekit auth endpoint: https://getindiekit.com/plugins/endpoints/auth
- Taproot/IndieAuth: https://github.com/Taproot/indieauth
