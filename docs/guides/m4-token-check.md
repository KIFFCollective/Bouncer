# M4 token check by hand

This guide closes the last M4 box in `docs/roadmap/v1.md`: a real client on
auth.kiff.website gets a token that demo.kiff.website accepts, and a token for another app
is refused. It takes about fifteen minutes.

The smoke script `apps/demo-app/scripts/smoke-m4.ts` does the same thing against local
servers. This guide does it against production, by hand, because an agent cannot sign in
there.

## What you need

- The bootstrap administrator account on auth.kiff.website. Only that account can open
  the clients page.
- A role with the `demo:read` permission in an organization (owners and admins have it).
  Roles come from the session's active organization, or from your only organization if
  you belong to exactly one (`chooseMembership` in `server/services/principal.ts`). If you
  belong to several and none is active, the token carries no permissions and the demo
  API answers 403. Step 7 shows how to fix that.
- A terminal with `node` and `curl`. The commands below are for Git Bash. Each one sets a
  shell variable that later steps use, so keep the same terminal window open.
- For step 9 only: this repository checked out, with `pnpm install` already run.

## Why the demo app alone is not enough

demo.kiff.website signs people in with the shared session cookie (SPEC D1), not with
OAuth. Its home page shows a principal with `credentialKind: "session"`, which proves
nothing about tokens. There is no OAuth client in the demo app, so you act as the client
yourself: your browser does the sign-in and consent, and `curl` does the code exchange.
The section at the end describes a small change that would make this a two minute check.

## Steps

### 1. Check the server lists the demo app as a token audience

Open https://auth.kiff.website/.well-known/oauth-authorization-server in the browser.

You should see a JSON document whose `issuer` is `https://auth.kiff.website`. Then open
https://auth.kiff.website/clients (signed in as the administrator).

You should see the heading "OAuth clients" and, under "Apps it may call", one checkbox
labelled `https://demo.kiff.website`. If you see "No apps accept tokens yet", the
`AUTH_OAUTH_RESOURCES` secret is missing again: set it and redeploy before going on.

### 2. Create a test client

On https://auth.kiff.website/clients, under "Create a client":

1. Kind: **Web app (people sign in)**.
2. Name: `m4-manual-check`.
3. Redirect URIs: `https://demo.kiff.website/oauth-check`. Nothing answers at that path.
   That is fine: you only need the address bar after the redirect.
4. Leave "First-party app" unticked, so you also see the consent page.
5. Apps it may call: tick `https://demo.kiff.website`.
6. Scopes it may ask for: tick `openid`, `demo:read` and `demo:write`.
7. Press **Create client**.

You should see "Copy the client secret now", with a Client ID and a secret. This is the
only time the secret is shown. Put both into the terminal:

```sh
CLIENT_ID='paste the client ID here'
CLIENT_SECRET='paste the secret here'
```

Then press **I have copied it**. The client appears in the "Clients" list.

### 3. Make a PKCE pair and the sign-in link

Run this in the same terminal. It prints a one-off verifier and the authorization link,
and keeps both in shell variables.

```sh
VERIFIER=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")
AUTHORIZE_URL=$(node -e "
const c = require('crypto');
const challenge = c.createHash('sha256').update(process.argv[1]).digest('base64url');
const p = new URLSearchParams({
  response_type: 'code',
  client_id: process.argv[2],
  redirect_uri: 'https://demo.kiff.website/oauth-check',
  scope: 'openid demo:read demo:write',
  state: 'm4-manual',
  code_challenge: challenge,
  code_challenge_method: 'S256',
  resource: 'https://demo.kiff.website',
});
console.log('https://auth.kiff.website/api/auth/oauth2/authorize?' + p);
" "$VERIFIER" "$CLIENT_ID")
echo "$AUTHORIZE_URL"
```

You should see one long URL starting with
`https://auth.kiff.website/api/auth/oauth2/authorize?response_type=code&client_id=`.

### 4. Sign in and allow the client

Copy that URL into the browser.

- If you are signed out, you land on the auth server's login page. Sign in with any
  method you normally use. You then continue to the consent page.
- If you are already signed in, you go straight to the consent page.

The consent page names the client `m4-manual-check`. Press **Allow**.

### 5. Copy the code from the address bar

The browser goes to `https://demo.kiff.website/oauth-check?code=...&state=m4-manual`. The
page itself is a "not found" page. Ignore it and copy the `code` value from the address
bar: everything after `code=` up to the next `&`. Check that `state=m4-manual` is there
too.

```sh
CODE='paste the code here'
```

Codes are short-lived and work once, so do the next step within a few minutes. If it
fails, go back to step 3.

### 6. Exchange the code for a token

Bash reads the `!` in the command below as a history lookup (`event not found`), so turn that
off first.

```sh
set +H
TOKEN=$(curl -s -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d grant_type=authorization_code \
  -d "code=$CODE" \
  -d redirect_uri=https://demo.kiff.website/oauth-check \
  -d "code_verifier=$VERIFIER" \
  -d resource=https://demo.kiff.website \
  https://auth.kiff.website/api/auth/oauth2/token \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const b=JSON.parse(s);if(!b.access_token){console.error(s);process.exit(1)}console.log(b.access_token)})")
echo "token has $(echo "$TOKEN" | tr -cd . | wc -c) dots"
```

You should see `token has 2 dots`: a JWT. If you see a JSON error instead, the usual
causes are an expired or reused code, or a mistyped secret. The token itself is not
printed; do not paste it anywhere public.

To read the token's claims without printing the signature:

```sh
node -e "console.log(JSON.parse(Buffer.from(process.argv[1].split('.')[1],'base64url')))" "$TOKEN"
```

You should see `iss: 'https://auth.kiff.website'` and `aud` naming
`https://demo.kiff.website` (it may be a list).

### 7. Call the demo API with the token

```sh
curl -s -H "Authorization: Bearer $TOKEN" https://demo.kiff.website/api/whoami
```

You should see HTTP 200 with a body like this:

```json
{"principal":{"id":"...","name":"...","kind":"user","credentialKind":"accessToken",
 "credentialId":"<your client ID>","orgId":"...","permissions":["demo:read","demo:write"]}}
```

The parts that prove the check are `credentialKind: "accessToken"` and `credentialId`
equal to your client ID.

If you see 403 `forbidden` and `permissions` would be empty, your session had no active
organization when the code was exchanged. The account page has no switch for this, so use
the browser console on an auth.kiff.website tab (F12, then Console):

```js
await (await fetch("/api/auth/organization/list")).json()
```

Copy the `id` of the organization you own, then:

```js
await fetch("/api/auth/organization/set-active", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ organizationId: "paste the id here" }),
})
```

Then repeat from step 3.

Optional write check:

```sh
curl -s -X POST -H "Authorization: Bearer $TOKEN" https://demo.kiff.website/api/notes
```

You should see `{"saved":true,"by":"..."}` if you have `demo:write`.

### 8. A token with no audience is refused

This shows the kit refuses what the server hands out when a client forgets `resource`.
Repeat steps 3 to 6, but delete the `resource:` line in step 3 and the `-d resource=...`
line in step 6. Then:

```sh
curl -s -H "Authorization: Bearer $TOKEN" https://demo.kiff.website/api/whoami
```

This step is optional. Either result passes: the token endpoint in step 6 refuses to issue
a token, or it issues an opaque token and the call answers HTTP 401 with
`{"error":"invalid_credential"}`, because the kit refuses opaque tokens (D5). The smoke
script accepts both too. This is not yet the wrong audience check; that is step 9.

### 9. A token for another app is refused

Production lists only one app in `AUTH_OAUTH_RESOURCES`, so the server will not mint a
token for a second production app. The simplest wrong-audience test is to point a local
copy of the demo app at the production auth server. The local copy's audience is
`http://localhost:5181`, so a token minted for `https://demo.kiff.website` is a
wrong-audience token for it. Nothing in production changes.

1. Get a fresh valid token with steps 3 to 6 (with `resource`).
2. In a second terminal, from the repository root, create `apps/demo-app/.env`:

   ```sh
   printf 'BOUNCER_AUTH_URL=https://auth.kiff.website\nBOUNCER_APP_URL=http://localhost:5181\n' > apps/demo-app/.env
   pnpm --filter demo-app dev
   ```

   Wait for the dev server to say it is listening on `http://localhost:5181`.
3. Back in the first terminal:

   ```sh
   curl -s -H "Authorization: Bearer $TOKEN" http://localhost:5181/api/whoami
   ```

   You should see HTTP 401 with `{"error":"wrong_audience"}`. The signature and issuer
   are fine (the local app fetched the production JWKS); only the audience is wrong.
4. Stop the dev server with Ctrl+C and delete `apps/demo-app/.env`.

The other way is to add a second origin, for example `https://other.kiff.website`, to
`AUTH_OAUTH_RESOURCES`, tick it on the client, and mint a token with that `resource`. It
needs no local checkout but changes a production secret twice, so the local way is
preferred.

### 10. Clean up and record the result

1. On https://auth.kiff.website/clients, remove the `m4-manual-check` client.
2. Close the terminal, which drops the token and secret from the shell.
3. Tick the M4 box "Deployed, with a client on auth.kiff.website getting a token
   demo.kiff.website accepts" in `docs/roadmap/v1.md`, and the matching Operator item in
   `docs/TODO.md`, with the date.

## A small change that would make this a two minute check (not built)

Add `apps/demo-app/scripts/token-check.ts`, a cut-down `smoke-m4.ts` for production. It
would read `CLIENT_ID` and `CLIENT_SECRET` from the environment, print the authorize URL
(step 3), ask you to paste the address bar URL after you allow the client (step 5), then
exchange the code and call `/api/whoami` and `/api/notes`, printing `ok` or `FAIL` like
the smoke scripts. It never prints the token. With that, the operator's part is: create
the client, run the script, open one link, press Allow, paste one URL.

A page in the demo app that acts as an OAuth client was considered and is not
recommended: it would put a client secret on the demo Worker for a one-off check. The
wrong-audience half would stay as step 9, because production has only one audience.
