<svelte:head>
  <title>Bouncer: shared sign-in and API access for apps on Cloudflare</title>
</svelte:head>

<a class="skip" href="#main">Skip to the content</a>

<header class="top">
  <div class="kiff-container top__inner">
    <a class="top__brand" href="/">Bouncer</a>
    <nav aria-label="Main">
      <ul class="top__links">
        <li><a href="#status">Status</a></li>
        <li><a href="#architecture">How it fits</a></li>
        <li><a href="#self-host">Self-host</a></li>
        <li><a href="https://github.com/KIFFCollective/Bouncer">GitHub</a></li>
      </ul>
    </nav>
  </div>
</header>

<main id="main" class="kiff-container prose kiff-stack">
  <section class="intro kiff-stack" aria-labelledby="top">
    <p class="muted">
      <span class="kiff-badge kiff-badge--warning">Pre-release</span>
      Version 0.1.0, MIT licence
    </p>
    <h1 id="top">Shared sign-in and API access for apps on Cloudflare Workers</h1>
    <p class="lead">
      Bouncer is one auth server that owns who people are, plus a small kit that lets every other
      app turn a session cookie, API key or OAuth token into the same principal and ask whether it
      may do something.
    </p>
    <p class="actions">
      <a class="kiff-button kiff-button--primary" href="https://github.com/KIFFCollective/Bouncer">
        Source on GitHub
      </a>
      <a class="kiff-button kiff-button--secondary" href="#self-host">Run it yourself</a>
    </p>
  </section>

  <section class="kiff-stack" aria-labelledby="problem">
    <h2 id="problem">The problem</h2>
    <p>
      A group of small apps that share users tends to grow one login per app. Each app then has its
      own users table, its own way of checking API keys, and its own idea of who is allowed to do
      what. Bouncer is built so that an app has none of that: no users table, no password handling,
      no auth library. It reads a credential and asks one function.
    </p>
    <p>
      It is made for apps that run on Void and Cloudflare Workers, which is the stack KIFF uses. It
      is not a hosted service. You deploy the auth server yourself, on your own Cloudflare account,
      and it keeps its data in your own D1 database.
    </p>
    <p>
      <strong>What this page does not claim.</strong> The repository has no comparison with Auth0,
      Clerk, Keycloak or similar products, so there is none here. If you already run one of those
      and it covers your apps, Bouncer is probably not what you need. Its narrow bet is that sharing
      one login and one permission model across a few apps on one platform should take an hour, not
      a project. That hour has not been measured yet (see below).
    </p>
    <p>
      Bouncer does not replace <a href="https://www.better-auth.com">Better Auth</a>. The auth
      server is Better Auth plus its API key and OAuth provider plugins, configured and wrapped. The
      new parts are the shared credential-to-principal kit, the permission manifests apps use to
      declare what they need, and the glue between them.
    </p>
  </section>

  <section class="kiff-stack" id="status" aria-labelledby="status-h">
    <h2 id="status-h">What works today, and what does not</h2>
    <p>
      Status: early. A small volunteer team runs it. <code>@kiffcollective/bouncer-core</code> and
      <code>@kiffcollective/bouncer-kit</code> 0.1.0 are on npm, published by hand, so they have no
      npm provenance yet. Until 1.0.0 a minor version may break things.
    </p>

    <div class="status-grid">
      <div class="kiff-card">
        <h3>Built and running on auth.kiff.website</h3>
        <ul>
          <li>Email and password sign-in. Sign-up is by invitation only.</li>
          <li>
            Sign in with a linked Google, GitHub, Bluesky or Mastodon account. Mastodon works only
            with servers the operator allows. An outside account never grants roles.
          </li>
          <li>Organisations with three roles: owner, admin and member.</li>
          <li>
            API keys for a person or an organisation, sent as
            <code>Authorization: Bearer bnc_…</code>, with an audit trail for create and revoke.
          </li>
          <li>
            An OAuth provider that issues JWT access tokens, which apps verify against the auth
            server's public keys.
          </li>
          <li>
            The kit: <code>verify()</code>, <code>can()</code>, an Origin check for
            cookie-authenticated writes, and Hono middleware.
          </li>
          <li>
            Permission manifests: each app lists its resources, actions and roles in one JSON file,
            and the auth server loads them.
          </li>
        </ul>
      </div>

      <div class="kiff-card">
        <h3>Built, with a gap</h3>
        <ul>
          <li>
            Public OAuth clients for MCP tools (dynamic registration with PKCE). It works in local
            development and CI. It is switched off on auth.kiff.website until the operator turns it
            on.
          </li>
          <li>
            Bearer-token check against the demo app in production. The code and the smoke tests
            pass; a real production token has not been checked by hand yet.
          </li>
          <li>
            A billing server template for plans, quotas and usage. It is built and tested but not
            deployed, and it takes no payments. No payment provider is chosen.
          </li>
        </ul>
      </div>

      <div class="kiff-card">
        <h3>Planned</h3>
        <ul>
          <li>Sign-in with a personal website (IndieAuth), on an allowlist of domains.</li>
          <li>
            Sending email. Today invitation links stand in for address verification, because there
            is no email provider yet.
          </li>
          <li>
            Switching the active organisation from the account page. A person in several
            organisations has no permissions until one is active.
          </li>
          <li>
            Releases built in CI with npm provenance. A second app wired from the docs alone, timed,
            to test the one hour goal.
          </li>
        </ul>
      </div>
    </div>

    <p>
      Not goals for v1: SAML, per-object permissions (sharing a single row), and apps outside the
      Cloudflare and Void stack. The apps are templates that you copy and deploy, not a package you
      upgrade. The full list of decisions is in
      <a href="https://github.com/KIFFCollective/Bouncer/blob/main/docs/SPEC.md">the spec</a> and
      <a href="https://github.com/KIFFCollective/Bouncer/blob/main/docs/roadmap/v1.md">
        the roadmap
      </a>.
    </p>
  </section>

  <section class="kiff-stack" id="architecture" aria-labelledby="arch">
    <h2 id="arch">How it fits together</h2>

    <figure class="diagram">
      <svg
        viewBox="0 0 400 470"
        role="img"
        aria-labelledby="diagram-title diagram-desc"
        xmlns="http://www.w3.org/2000/svg"
      >
        <title id="diagram-title">Bouncer architecture</title>
        <desc id="diagram-desc">
          Outside identity providers prove who a person is to the auth server. The auth server
          issues a session, API key or OAuth token. The person, script or MCP client sends it to
          your app. The kit in your app checks it, asking the auth server for sessions and keys and
          checking tokens against the auth server's public keys.
        </desc>
        <defs>
          <marker
            id="head"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0,0 L10,5 L0,10 z" class="d-arrow" />
          </marker>
        </defs>

        <rect class="d-box" x="10" y="10" width="320" height="58" rx="8" />
        <text class="d-title" x="26" y="34">Outside identity (optional)</text>
        <text class="d-sub" x="26" y="55">Google, GitHub, Bluesky, Mastodon</text>

        <line class="d-line" x1="170" y1="68" x2="170" y2="118" marker-end="url(#head)" />
        <text class="d-note" x="182" y="98">proves who you are, grants nothing</text>

        <rect class="d-box d-box--main" x="10" y="118" width="320" height="82" rx="8" />
        <text class="d-title" x="26" y="142">Auth server (you deploy it)</text>
        <text class="d-sub" x="26" y="163">Better Auth on Workers and D1</text>
        <text class="d-sub" x="26" y="183">owns people, organisations, roles</text>

        <line class="d-line" x1="170" y1="200" x2="170" y2="250" marker-end="url(#head)" />
        <text class="d-note" x="182" y="230">issues a session, API key or token</text>

        <rect class="d-box" x="10" y="250" width="320" height="58" rx="8" />
        <text class="d-title" x="26" y="274">Person, script or MCP client</text>
        <text class="d-sub" x="26" y="295">holds one of the three credentials</text>

        <line class="d-line" x1="170" y1="308" x2="170" y2="358" marker-end="url(#head)" />
        <text class="d-note" x="182" y="338">sends it to the app</text>

        <rect class="d-box d-box--main" x="10" y="358" width="320" height="94" rx="8" />
        <text class="d-title" x="26" y="382">Your app, with the kit</text>
        <text class="d-sub d-mono" x="26" y="405">verify(request) → Principal</text>
        <text class="d-sub d-mono" x="26" y="426">can(principal, "notes", "read")</text>

        <path
          class="d-line d-line--dashed"
          d="M330,405 H364 V159 H334"
          fill="none"
          marker-end="url(#head)"
        />
        <text class="d-note" transform="translate(382 282) rotate(-90)" text-anchor="middle">
          asks it to check sessions and keys
        </text>
      </svg>
      <figcaption>
        Sessions and API keys are checked by asking the auth server (one network call, which the kit
        reuses within a request). OAuth access tokens are JWTs that the kit checks locally against
        the auth server's public keys.
      </figcaption>
    </figure>

    <p>
      The kit depends only on <code>core</code> and <code>jose</code>. <code>core</code> has no
      dependencies. Apps never read the auth server's database. If the kit cannot decide, it returns
      an error or nothing, never a principal.
    </p>
  </section>

  <section class="kiff-stack" id="self-host" aria-labelledby="self">
    <h2 id="self">Run it yourself</h2>
    <p>
      You need Node.js 24.22 or later (or 26.12 or later) and pnpm. Trying it locally needs no cloud
      account.
    </p>

    <h3>1. Try it on your machine</h3>
    <pre><code>git clone https://github.com/KIFFCollective/Bouncer.git
cd Bouncer
pnpm install
pnpm check</code></pre>
    <p>
      Create <code>apps/auth-server/.env</code> with your own setup token of at least 32 characters
      (<code>openssl rand -base64 32</code>), and <code>apps/demo-app/.env</code>:
    </p>
    <pre><code># apps/auth-server/.env
AUTH_BOOTSTRAP_EMAIL=owner@example.com
AUTH_SETUP_TOKEN=&lt;your setup token&gt;
AUTH_OAUTH_RESOURCES=demo=http://localhost:5181

# apps/demo-app/.env
BOUNCER_AUTH_URL=http://localhost:5180
BOUNCER_APP_URL=http://localhost:5181</code></pre>
    <p>
      Start each app in its own terminal, then open
      <code>http://localhost:5180/sign-up?setup</code> to create the administrator.
    </p>
    <pre><code>pnpm --filter auth-server dev
pnpm --filter demo-app dev</code></pre>

    <h3>2. Add it to an app</h3>
    <pre><code>pnpm add @kiffcollective/bouncer-kit@^0.1.0 @kiffcollective/bouncer-core@^0.1.0</code></pre>
    <p>
      Then declare the app's permissions in <code>bouncer.permissions.json</code>, add the file to
      the auth server's <code>permissions/</code> folder, set two environment values, and protect
      routes with <code>requirePermission()</code>. The README walks through each step with code,
      including the auth server change that is still a reviewed edit and not automatic.
    </p>

    <h3>3. Deploy</h3>
    <p>
      This needs a Cloudflare account. The committed <code>void.lock.json</code> files and the
      <code>routes</code> domains belong to the KIFF deployment, so delete the lock file and change
      the domain first. Then, from <code>apps/auth-server</code>:
    </p>
    <pre><code>pnpm exec void connect --platform cloudflare
pnpm run deploy
pnpm exec void secret put AUTH_BOOTSTRAP_EMAIL
pnpm exec void secret put AUTH_SETUP_TOKEN</code></pre>
    <p>
      Create the administrator at <code>&lt;your URL&gt;/sign-up?setup</code> straight away, then
      remove <code>AUTH_SETUP_TOKEN</code>. Apps that share a session cookie need custom domains
      under one parent domain, set as <code>AUTH_COOKIE_DOMAIN</code>. That does not work on
      <code>workers.dev</code>.
    </p>
    <p><a href="https://github.com/KIFFCollective/Bouncer#readme">Read the full README</a></p>
  </section>

  <section class="kiff-stack" aria-labelledby="licence">
    <h2 id="licence">Licence</h2>
    <p>
      The repository is MIT (<a
        href="https://github.com/KIFFCollective/Bouncer/blob/main/LICENSE.md"
      >
        LICENSE.md
      </a>). It is MIT on purpose, because <code>core</code> and <code>kit</code> are bundled into
      every app that uses them, and a copyleft licence would bind those apps. One exception: the
      auth server's pages use the
      <a href="https://github.com/KIFFCollective/kiff-ui">KIFF UI kit</a>, which is
      AGPL-3.0-or-later. This page uses it too. Check its terms before you deploy those pages as
      they are, or replace them.
    </p>
  </section>
</main>

<footer class="foot">
  <div class="kiff-container">
    <p>
      Bouncer is a <a href="https://kiff.website/projects/bouncer/">KIFF Collective</a> project:
      free software, run in the open.
      <a href="https://github.com/KIFFCollective/Bouncer">Source</a>,
      <a href="https://github.com/KIFFCollective/Bouncer/issues">issues</a>,
      <a href="https://github.com/KIFFCollective/Bouncer/blob/main/SECURITY.md">
        report a vulnerability
      </a>. This page has no analytics and sets no cookies.
    </p>
  </div>
</footer>
