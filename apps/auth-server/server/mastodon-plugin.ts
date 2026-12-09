// A login-only Better Auth plugin for Mastodon accounts, M6 S5 (SPEC 17, D28). Better
// Auth's generic OAuth plugin needs one fixed client per provider, but every Mastodon
// instance needs its own app registered at runtime, so the protocol steps live in
// mastodon-config.ts and this plugin hands the proven identity to Better Auth's own
// account code, as the atproto plugin does: `handleOAuthUserInfo` for sign-in and
// `linkOAuthAccount` for linking. So the S1 and S2 rules apply unchanged: no sign-up
// without an invitation (D21), no matching on email (D18, D20; Mastodon gives none),
// tokens never stored (D24), and the `identity.link` audit entry from the account hook
// (D22).
//
// Only allowlisted instances are used (D28). The identity is `<host>/<account id>`.

import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import {
  APIError,
  createAuthEndpoint,
  getSessionFromCtx,
  isAPIError,
  sessionMiddleware,
} from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { handleOAuthUserInfo, linkOAuthAccount } from "better-auth/oauth2";
import { z } from "zod";
import {
  authorizationUrl,
  completeSignIn,
  discoverInstance,
  getOrRegisterApp,
  MASTODON_PATHS,
  MASTODON_PROVIDER_ID,
  MASTODON_SCOPE,
  type MastodonAppStore,
  MastodonError,
  type MastodonServer,
  mastodonRedirectUri,
  mockMastodonFetch,
  normalizeInstance,
  randomToken,
} from "./mastodon-config.ts";
import { canLink, canSignIn, type OutsideProvider } from "./outside-providers.ts";

export interface MastodonPluginOptions {
  /** The `mastodon` entry of AUTH_OUTSIDE_PROVIDERS, or null when it is not enabled (D23). */
  readonly provider: OutsideProvider | null;
  /** This server's origin, for the redirect URI and the app's website. */
  readonly origin: string;
  /** The email Better Auth sees for every Mastodon identity (OUTSIDE_PLACEHOLDER_EMAIL). */
  readonly email: string;
  /** Where registered apps are kept, given the auth secret (services/mastodon-apps.ts). */
  readonly apps: (secret: string) => MastodonAppStore;
  /** For tests. Defaults to the mock fetch in mock mode, else the global fetch. */
  readonly fetch?: typeof fetch;
}

/** Where the flow goes next, kept in the database with the PKCE verifier. */
interface FlowState {
  readonly server: MastodonServer;
  readonly redirectUri: string;
  readonly clientId: string;
  readonly verifier: string;
  readonly callbackURL: string;
  readonly newUserURL: string;
  readonly errorURL: string;
  /** Only flows started from the sign-up page with an invitation may create a user (D21). */
  readonly requestSignUp: boolean;
  /** Set when a signed-in user links an identity (SPEC 17 flow 3). */
  readonly link: { readonly userId: string; readonly email: string } | null;
}

/** Browser binding: the state, in a signed cookie, must come back with the callback. */
const STATE_COOKIE = "mastodon_state";
const STATE_SECONDS = 600;
const FALLBACK_ERROR_URL = "/login?outside_error=1";

const startBody = {
  /** The instance host. May be left out when only one instance is allowed. */
  instance: z.string().trim().max(253).optional(),
  callbackURL: z.string().startsWith("/"),
  errorCallbackURL: z.string().startsWith("/"),
};

export function mastodonSignIn(options: MastodonPluginOptions) {
  return {
    id: "bouncer-mastodon",
    endpoints: {
      /** Starts a sign-in (SPEC 17 flows 1 and 2). Server-only; the HTTP path is off. */
      signInMastodon: createAuthEndpoint(
        MASTODON_PATHS.signIn,
        {
          method: "POST",
          body: z.object({
            ...startBody,
            newUserCallbackURL: z.string().startsWith("/").optional(),
            requestSignUp: z.boolean().optional(),
          }),
        },
        async (c) => {
          const provider = enabledProvider(options);
          if (!canSignIn(provider)) throw notAvailable();
          return start(c, options, provider, c.body.instance, {
            callbackURL: relative(c.body.callbackURL),
            newUserURL: relative(c.body.newUserCallbackURL ?? c.body.callbackURL),
            errorURL: relative(c.body.errorCallbackURL),
            requestSignUp: c.body.requestSignUp === true,
            link: null,
          });
        },
      ),

      /** Starts linking to the signed-in user (flow 3, D22). Server-only; the HTTP path is off. */
      linkMastodon: createAuthEndpoint(
        MASTODON_PATHS.link,
        { method: "POST", body: z.object(startBody), use: [sessionMiddleware] },
        async (c) => {
          const provider = enabledProvider(options);
          if (!canLink(provider)) throw notAvailable();
          const { user } = c.context.session;
          return start(c, options, provider, c.body.instance, {
            callbackURL: relative(c.body.callbackURL),
            newUserURL: relative(c.body.callbackURL),
            errorURL: relative(c.body.errorCallbackURL),
            requestSignUp: false,
            link: { userId: user.id, email: user.email },
          });
        },
      ),

      /** The instance sends the person back here. */
      mastodonCallback: createAuthEndpoint(
        MASTODON_PATHS.callback,
        {
          method: "GET",
          query: z
            .object({
              state: z.string().max(200),
              code: z.string().max(2000),
              error: z.string().max(200),
              error_description: z.string().max(2000),
            })
            .partial(),
          metadata: { isAction: false },
        },
        async (c) => callback(c, options),
      ),
    },
  } satisfies BetterAuthPlugin;
}

type EndpointContext = GenericEndpointContext;

function enabledProvider(options: MastodonPluginOptions): OutsideProvider {
  if (options.provider === null) throw notAvailable();
  return options.provider;
}

function notAvailable(): APIError {
  return new APIError("NOT_FOUND", {
    code: "PROVIDER_NOT_FOUND",
    message: "Mastodon sign-in is not enabled.",
  });
}

/** A same-site path. The pages pass fixed paths; this only guards against a mistake. */
function relative(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new APIError("BAD_REQUEST", { code: "INVALID_CALLBACK_URL", message: "Bad path." });
  }
  return path;
}

function fetchFor(options: MastodonPluginOptions): typeof fetch {
  if (options.fetch !== undefined) return options.fetch;
  const mockUrl = options.provider?.baseUrl ?? null;
  return mockUrl === null ? fetch : mockMastodonFetch(mockUrl);
}

/** The instance the person picked, if it is allowlisted (D28). */
function allowedInstance(provider: OutsideProvider, typed: string | undefined): string | null {
  const only = provider.instances.length === 1 ? provider.instances[0] : undefined;
  const host = typed === undefined || typed === "" ? (only ?? null) : normalizeInstance(typed);
  return host !== null && provider.instances.includes(host) ? host : null;
}

type FlowTarget = Omit<FlowState, "server" | "redirectUri" | "clientId" | "verifier">;

async function start(
  c: EndpointContext,
  options: MastodonPluginOptions,
  provider: OutsideProvider,
  instance: string | undefined,
  target: FlowTarget,
) {
  const host = allowedInstance(provider, instance);
  if (host === null) {
    throw new APIError("BAD_REQUEST", {
      code: "INSTANCE_NOT_ALLOWED",
      message: "That Mastodon server is not one this site accepts.",
    });
  }
  const fetchImpl = fetchFor(options);
  const redirectUri = mastodonRedirectUri(options.origin);
  let url: string;
  const state = randomToken();
  const verifier = randomToken();
  try {
    const server = await discoverInstance(host, fetchImpl);
    const app = await getOrRegisterApp(
      options.apps(c.context.secret),
      server,
      redirectUri,
      options.origin,
      fetchImpl,
    );
    url = await authorizationUrl(server, app, state, verifier);
    const flow: FlowState = { ...target, server, redirectUri, clientId: app.clientId, verifier };
    await c.context.internalAdapter.createVerificationValue({
      identifier: stateKey(state),
      value: JSON.stringify(flow),
      expiresAt: new Date(Date.now() + STATE_SECONDS * 1000),
    });
  } catch (error) {
    if (!(error instanceof MastodonError)) throw error;
    c.context.logger.warn("mastodon: could not start sign-in", error.message);
    throw new APIError("BAD_REQUEST", {
      code: "INSTANCE_NOT_REACHED",
      message: "That Mastodon server could not be reached. Try again later.",
    });
  }
  const cookie = c.context.createAuthCookie(STATE_COOKIE, { maxAge: STATE_SECONDS });
  await c.setSignedCookie(cookie.name, state, c.context.secret, cookie.attributes);
  return c.json({ url, redirect: false });
}

function stateKey(state: string): string {
  return `mastodon-state:${state}`;
}

async function callback(c: EndpointContext, options: MastodonPluginOptions): Promise<never> {
  const provider = enabledProvider(options);
  const query = (c.query ?? {}) as Record<string, string | undefined>;

  // The state must be the one this browser started (login CSRF). Checked before the
  // stored state is used, so a stray callback leaves it alone.
  const cookie = c.context.createAuthCookie(STATE_COOKIE);
  const bound = await c.getSignedCookie(cookie.name, c.context.secret);
  c.setCookie(cookie.name, "", { ...cookie.attributes, maxAge: 0 });
  const state = query.state;
  if (state === undefined || typeof bound !== "string" || bound !== state) {
    fail(c, FALLBACK_ERROR_URL, "state_mismatch");
  }
  // Consumed atomically, so a callback works once.
  const row = await c.context.internalAdapter.consumeVerificationValue(stateKey(state));
  let flow: FlowState | null = null;
  try {
    flow = row === null ? null : (JSON.parse(row.value) as FlowState);
  } catch {
    flow = null;
  }
  if (flow === null) fail(c, FALLBACK_ERROR_URL, "state_mismatch");
  if (query.error !== undefined) {
    fail(c, flow.errorURL, query.error === "access_denied" ? "access_denied" : "mastodon_refused");
  }
  // The operator may have removed the instance from the allowlist since the flow started.
  if (query.code === undefined || !provider.instances.includes(flow.server.host)) {
    fail(c, flow.errorURL, "mastodon_refused");
  }

  const fetchImpl = fetchFor(options);
  const apps = options.apps(c.context.secret);
  const app = await apps.get(flow.server.host, flow.redirectUri);
  if (app === null || app.clientId !== flow.clientId) fail(c, flow.errorURL, "mastodon_refused");
  let identity: Awaited<ReturnType<typeof completeSignIn>>;
  try {
    identity = await completeSignIn(flow.server, app, query.code, flow.verifier, fetchImpl);
  } catch (error) {
    if (!(error instanceof MastodonError)) throw error;
    c.context.logger.warn("mastodon: callback refused", error.message);
    // The instance no longer knows the app: register a new one next time.
    if (error.code === "invalid_client") await apps.remove(app.host, app.redirectUri);
    fail(c, flow.errorURL, "mastodon_refused");
  }

  const account = {
    providerId: MASTODON_PROVIDER_ID,
    accountId: identity.accountId,
    scope: MASTODON_SCOPE,
  };
  const profile = { accountId: identity.accountId };

  if (flow.link !== null) {
    // D22: the session that started the link must still be live, in this browser.
    const session = await getSessionFromCtx(c);
    if (session === null || session.user.id !== flow.link.userId) {
      fail(c, flow.errorURL, "unable_to_link_account");
    }
    const linked = await linkOAuthAccount(c, {
      link: flow.link,
      userInfo: { email: options.email, emailVerified: false, name: identity.name },
      account,
      profile,
      scopes: [MASTODON_SCOPE],
    });
    if (!linked.linked) fail(c, flow.errorURL, linked.error.code);
    throw c.redirect(flow.callbackURL);
  }

  let result: Awaited<ReturnType<typeof handleOAuthUserInfo>>;
  try {
    result = await handleOAuthUserInfo(c, {
      userInfo: {
        id: identity.accountId,
        email: options.email,
        emailVerified: false,
        name: identity.name,
      },
      account,
      callbackURL: flow.callbackURL,
      disableSignUp: !flow.requestSignUp,
      overrideUserInfo: false,
      source: { method: "oauth", oauth: { providerId: MASTODON_PROVIDER_ID, profile } },
    });
  } catch (error) {
    if (isAPIError(error) && typeof error.body?.code === "string") {
      fail(c, flow.errorURL, error.body.code);
    }
    throw error;
  }
  if (result.error !== null) fail(c, flow.errorURL, result.error.split(" ").join("_"));
  await setSessionCookie(c, result.data);
  throw c.redirect(result.isRegister ? flow.newUserURL : flow.callbackURL);
}

function fail(c: EndpointContext, url: string, code: string): never {
  const separator = url.includes("?") ? "&" : "?";
  throw c.redirect(`${url}${separator}error=${encodeURIComponent(code)}`);
}
