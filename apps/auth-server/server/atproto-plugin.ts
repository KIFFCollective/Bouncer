// A login-only Better Auth plugin for Atmosphere (atproto OAuth) accounts, M6 S3
// (SPEC 17, DECISIONS 2026-11-21). Better Auth cannot do atproto OAuth itself (DPoP,
// pushed authorization requests, a URL client id), so the protocol runs in
// `@atcute/oauth-node-client` (atproto-config.ts) and this plugin hands the proven
// identity to Better Auth's own account code: `handleOAuthUserInfo` for sign-in and
// `linkOAuthAccount` for linking, the same functions its built-in providers use. So the
// rules S1 and S2 set for Google and GitHub apply unchanged: no sign-up without an
// invitation (D21), no matching on email (D18, D20), tokens never stored (D24), and the
// `identity.link` audit entry from the account hook (D22).
//
// The identity is the DID (`account.accountId`), never the handle (SPEC 17). The library
// re-resolves the DID returned with the token and refuses it unless it maps back to the
// authorization server that issued the token. After the callback the upstream grant is
// revoked and nothing of it is kept (D24).
//
// Upstream candidate: Better Auth has no atproto plugin that runs on Workers
// (better-auth/better-auth#9565 is Node-only). The operator decides whether to offer it.

import type { AuthorizeTarget, StateStore, StoredState } from "@atcute/oauth-node-client";
import { OAuthCallbackError } from "@atcute/oauth-node-client";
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
  ATPROTO_PATHS,
  ATPROTO_PROVIDER_ID,
  ATPROTO_SCOPE,
  createAtprotoClient,
  loopbackBounce,
  normalizeAtprotoIdentifier,
  readAtprotoKeys,
} from "./atproto-config.ts";
import { canLink, canSignIn, type OutsideProvider } from "./outside-providers.ts";

export interface AtprotoPluginOptions {
  /** The `atproto` entry of AUTH_OUTSIDE_PROVIDERS, or null when it is not enabled (D23). */
  readonly provider: OutsideProvider | null;
  /** This server's origin, for the client id and redirect URI. */
  readonly origin: string;
  /** AUTH_ATPROTO_PRIVATE_KEY, unparsed. Needed on a public origin. */
  readonly privateKey: unknown;
  /**
   * The email Better Auth sees for every Atmosphere identity. atproto gives none, and
   * Bouncer never matches on email anyway (OUTSIDE_PLACEHOLDER_EMAIL).
   */
  readonly email: string;
}

/** Where the flow goes next, kept with the library's state in the database. */
interface FlowState {
  readonly callbackURL: string;
  readonly newUserURL: string;
  readonly errorURL: string;
  /** Only flows started from the sign-up page with an invitation may create a user (D21). */
  readonly requestSignUp: boolean;
  /** Set when a signed-in user links an identity (SPEC 17 flow 3). */
  readonly link: { readonly userId: string; readonly email: string } | null;
  /** What the person typed, used as a new user's display name. */
  readonly identifier: string;
}

/** Browser binding: the state id, in a signed cookie, must come back with the callback. */
const STATE_COOKIE = "atproto_state";
const STATE_SECONDS = 600;
/** Where a callback with no usable state sends people. */
const FALLBACK_ERROR_URL = "/login?outside_error=1";

const startBody = {
  /** A handle or DID. */
  identifier: z.string().trim().min(1).max(300),
  callbackURL: z.string().startsWith("/"),
  errorCallbackURL: z.string().startsWith("/"),
};

export function atprotoSignIn(options: AtprotoPluginOptions) {
  return {
    id: "bouncer-atproto",
    endpoints: {
      /** Starts a sign-in (SPEC 17 flows 1 and 2). Server-only; the HTTP path is off. */
      signInAtproto: createAuthEndpoint(
        ATPROTO_PATHS.signIn,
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
          return start(c, options, {
            callbackURL: relative(c.body.callbackURL),
            newUserURL: relative(c.body.newUserCallbackURL ?? c.body.callbackURL),
            errorURL: relative(c.body.errorCallbackURL),
            requestSignUp: c.body.requestSignUp === true,
            link: null,
            identifier: c.body.identifier,
          });
        },
      ),

      /** Starts linking to the signed-in user (flow 3, D22). Server-only; the HTTP path is off. */
      linkAtproto: createAuthEndpoint(
        ATPROTO_PATHS.link,
        { method: "POST", body: z.object(startBody), use: [sessionMiddleware] },
        async (c) => {
          const provider = enabledProvider(options);
          if (!canLink(provider)) throw notAvailable();
          const { user } = c.context.session;
          return start(c, options, {
            callbackURL: relative(c.body.callbackURL),
            newUserURL: relative(c.body.callbackURL),
            errorURL: relative(c.body.errorCallbackURL),
            requestSignUp: false,
            link: { userId: user.id, email: user.email },
            identifier: c.body.identifier,
          });
        },
      ),

      /** The client metadata document; its URL is the client id. */
      atprotoClientMetadata: createAuthEndpoint(
        ATPROTO_PATHS.metadata,
        { method: "GET", metadata: { isAction: false } },
        async (c) => {
          enabledProvider(options);
          const client = clientFor(options, unusedStates);
          if (client.keyset === undefined) throw notAvailable();
          return c.json(client.metadata);
        },
      ),

      /** The public keys for `private_key_jwt`. Never the private parts. */
      atprotoJwks: createAuthEndpoint(
        ATPROTO_PATHS.jwks,
        { method: "GET", metadata: { isAction: false } },
        async (c) => {
          enabledProvider(options);
          const jwks = clientFor(options, unusedStates).jwks;
          if (jwks === undefined) throw notAvailable();
          return c.json(jwks);
        },
      ),

      /** The authorization server sends the person back here. */
      atprotoCallback: createAuthEndpoint(
        ATPROTO_PATHS.callback,
        {
          method: "GET",
          query: z
            .object({
              state: z.string().max(200),
              code: z.string().max(2000),
              iss: z.string().max(500),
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
type ActorIdentifier = Extract<AuthorizeTarget, { type: "account" }>["identifier"];

function enabledProvider(options: AtprotoPluginOptions): OutsideProvider {
  if (options.provider === null) throw notAvailable();
  return options.provider;
}

function notAvailable(): APIError {
  return new APIError("NOT_FOUND", {
    code: "PROVIDER_NOT_FOUND",
    message: "Bluesky sign-in is not enabled.",
  });
}

/** A same-site path. The pages pass fixed paths; this only guards against a mistake. */
function relative(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new APIError("BAD_REQUEST", { code: "INVALID_CALLBACK_URL", message: "Bad path." });
  }
  return path;
}

async function start(c: EndpointContext, options: AtprotoPluginOptions, flow: FlowState) {
  const identifier = normalizeAtprotoIdentifier(flow.identifier);
  if (identifier === null) {
    throw new APIError("BAD_REQUEST", {
      code: "INVALID_HANDLE",
      message: "Enter a Bluesky handle such as alice.bsky.social.",
    });
  }
  const client = clientFor(options, databaseStates(c));
  let result: Awaited<ReturnType<typeof client.authorize>>;
  try {
    result = await client.authorize({
      // Checked by normalizeAtprotoIdentifier; the library checks it again.
      target: { type: "account", identifier: identifier as ActorIdentifier },
      state: { ...flow, identifier },
    });
  } catch (error) {
    // Handle, DID document or authorization server failures look alike to the person.
    c.context.logger.warn("atproto: could not start sign-in", describe(error));
    throw new APIError("BAD_REQUEST", {
      code: "HANDLE_NOT_RESOLVED",
      message: "That Bluesky account could not be reached. Check the handle and try again.",
    });
  }
  const cookie = c.context.createAuthCookie(STATE_COOKIE, { maxAge: STATE_SECONDS });
  await c.setSignedCookie(cookie.name, result.stateId, c.context.secret, cookie.attributes);
  return c.json({ url: result.url.href, redirect: false });
}

async function callback(c: EndpointContext, options: AtprotoPluginOptions): Promise<never> {
  // Local development: atproto loopback clients must use 127.0.0.1, but the cookies live
  // on localhost.
  const bounce = c.request === undefined ? null : loopbackBounce(c.request.url);
  if (bounce !== null) throw c.redirect(bounce);
  enabledProvider(options);

  const query = (c.query ?? {}) as Record<string, string | undefined>;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string") params.set(key, value);
  }

  // The state must be the one this browser started (login CSRF). Checked before the
  // state is used, so a stray callback leaves it alone.
  const cookie = c.context.createAuthCookie(STATE_COOKIE);
  const bound = await c.getSignedCookie(cookie.name, c.context.secret);
  c.setCookie(cookie.name, "", { ...cookie.attributes, maxAge: 0 });
  const state = params.get("state");
  if (state === null || typeof bound !== "string" || bound !== state) {
    fail(c, FALLBACK_ERROR_URL, "state_mismatch");
  }

  const states = databaseStates(c);
  const client = clientFor(options, states);
  let did: string;
  let flow: FlowState;
  try {
    const result = await client.callback(params);
    did = result.session.did;
    flow = result.state as FlowState;
  } catch (error) {
    const errorURL = (states.consumed?.userState as FlowState | undefined)?.errorURL;
    const code =
      error instanceof OAuthCallbackError && /^[a-z_]{1,64}$/.test(error.error)
        ? error.error === "invalid_request"
          ? "atproto_callback_refused"
          : error.error
        : "atproto_callback_refused";
    c.context.logger.warn("atproto: callback refused", describe(error));
    fail(c, errorURL ?? FALLBACK_ERROR_URL, code);
  }
  // Bouncer needed only the proof (D24): end the upstream grant. Best effort.
  await client.revoke(did).catch(() => undefined);

  const account = { providerId: ATPROTO_PROVIDER_ID, accountId: did, scope: ATPROTO_SCOPE };
  const profile = { did };

  if (flow.link !== null) {
    // D22: the session that started the link must still be live, in this browser.
    const session = await getSessionFromCtx(c);
    if (session === null || session.user.id !== flow.link.userId) {
      fail(c, flow.errorURL, "unable_to_link_account");
    }
    const linked = await linkOAuthAccount(c, {
      link: flow.link,
      userInfo: { email: options.email, emailVerified: false, name: flow.identifier },
      account,
      profile,
      scopes: [ATPROTO_SCOPE],
    });
    if (!linked.linked) fail(c, flow.errorURL, linked.error.code);
    throw c.redirect(flow.callbackURL);
  }

  let result: Awaited<ReturnType<typeof handleOAuthUserInfo>>;
  try {
    result = await handleOAuthUserInfo(c, {
      userInfo: { id: did, email: options.email, emailVerified: false, name: flow.identifier },
      account,
      callbackURL: flow.callbackURL,
      disableSignUp: !flow.requestSignUp,
      overrideUserInfo: false,
      source: { method: "oauth", oauth: { providerId: ATPROTO_PROVIDER_ID, profile } },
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

/** An error's class and message for the log. Never tokens or keys: the library's messages hold neither. */
function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
}

function clientFor(options: AtprotoPluginOptions, states: StateStore) {
  return createAtprotoClient({
    origin: options.origin,
    keys: readAtprotoKeys(options.privateKey),
    mockUrl: options.provider?.baseUrl ?? null,
    states,
  });
}

/** For endpoints that never start or finish a flow. */
const unusedStates: StateStore = {
  get: () => undefined,
  set: () => {
    throw new Error("atproto: no state store here");
  },
  delete: () => undefined,
  clear: () => undefined,
};

/**
 * The library's authorization state, in Better Auth's `verification` table for ten
 * minutes, as Better Auth keeps its own OAuth state. Reading a state consumes it
 * atomically, so a callback can be used once. `consumed` keeps the last one read, so a
 * refused callback can still go to the page its flow named.
 */
function databaseStates(c: EndpointContext): StateStore & { consumed: StoredState | null } {
  const adapter = c.context.internalAdapter;
  const key = (id: string) => `atproto-state:${id}`;
  const store = {
    consumed: null as StoredState | null,
    async get(id: string) {
      const row = await adapter.consumeVerificationValue(key(id));
      if (row === null) return undefined;
      try {
        store.consumed = JSON.parse(row.value) as StoredState;
      } catch {
        return undefined;
      }
      return store.consumed;
    },
    async set(id: string, value: StoredState) {
      const row = await adapter.createVerificationValue({
        identifier: key(id),
        value: JSON.stringify(value),
        expiresAt: new Date(value.expiresAt),
      });
      if (row === null) throw new Error("atproto: could not store the authorization state");
    },
    // `get` already removed it.
    async delete() {},
    async clear() {},
  };
  return store;
}
