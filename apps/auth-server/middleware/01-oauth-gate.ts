// Runs before Void forwards `/api/auth/*` to Better Auth (global middleware is
// registered ahead of the internal auth route, checked in Void 1.12.2's route table
// generator). Two request shapings from server/oauth-gate.ts, both for things the OAuth
// provider plugin cannot be configured to do:
//
// - `resource` indicators that differ from a configured audience only by a trailing
//   slash are rewritten to the audience, so MCP clients that send `https://host/`
//   get the same tokens as ones that send `https://host`. Unchanged requests pass
//   through untouched.
// - open client registrations are refused unless they are public native clients.
//
// A rewritten request never reaches Void's own auth route: it goes straight to the
// Better Auth handler with the same instance that route would use (`__voidAuth`, see
// server/void-auth.ts). Void's auth middleware still wraps this chain, so session
// cookies and cache headers get the usual post-processing either way.

import { defineMiddleware } from "void";
import { getUser } from "void/auth";
import { readAuthSettings } from "../server/auth-settings.ts";
import {
  isFormContentType,
  normalizeAuthorizeUrl,
  normalizeResourceForm,
  openRegistrationProblem,
} from "../server/oauth-gate.ts";
import { getAuth } from "../server/void-auth.ts";

const AUTHORIZE_PATH = "/api/auth/oauth2/authorize";
const TOKEN_PATH = "/api/auth/oauth2/token";
const REGISTER_PATH = "/api/auth/oauth2/register";

export default defineMiddleware(async (c, next) => {
  const path = c.req.path;
  if (path !== AUTHORIZE_PATH && path !== TOKEN_PATH && path !== REGISTER_PATH) return next();

  const request = c.req.raw;
  const settings = readAuthSettings(c.env as Record<string, unknown>);

  if (path === REGISTER_PATH) {
    // Only the open mode needs shaping: a signed-in registration goes through the
    // plugin's own clientPrivileges check, and the plugin refuses everything while
    // AUTH_OAUTH_DCR is "off".
    if (getUser() !== null || settings.oauthDcr !== "public") return next();
    // The clone's body is read here; the original request reaches Better Auth unread.
    const metadata = await request
      .clone()
      .json()
      .catch(() => null);
    const problem = openRegistrationProblem(metadata);
    if (problem === null) return next();
    return new Response(
      JSON.stringify({ error: "invalid_client_metadata", error_description: problem }),
      {
        status: 400,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      },
    );
  }

  const audiences = settings.oauthResources.map(({ origin }) => origin);
  const rewritten =
    path === AUTHORIZE_PATH
      ? await rewriteAuthorize(request, audiences)
      : await rewriteForm(request, audiences);
  // Unchanged requests keep Void's own auth route, so this adds work only to the
  // mismatched MCP clients it exists for.
  return rewritten === null ? next() : getAuth(c).handler(rewritten);
});

/** A request with every `resource` value mapped to its configured audience. */
async function rewriteAuthorize(
  request: Request,
  audiences: readonly string[],
): Promise<Request | null> {
  if (request.method === "GET" || request.method === "HEAD") {
    const url = normalizeAuthorizeUrl(request.url, audiences);
    return url === null ? null : new Request(url, request);
  }
  return rewriteForm(request, audiences);
}

/** A form POST with every `resource` value mapped to its configured audience. */
async function rewriteForm(
  request: Request,
  audiences: readonly string[],
): Promise<Request | null> {
  if (request.method !== "POST") return null;
  if (!isFormContentType(request.headers.get("content-type"))) return null;
  // Read the clone, never the request itself: an unchanged request must reach Better
  // Auth with its body still unread (Void's auth route reads `c.req.raw`).
  const body = normalizeResourceForm(await request.clone().text(), audiences);
  if (body === null) return null;
  const headers = new Headers(request.headers);
  // The rebuilt body has a new length; the runtime sets the header itself.
  headers.delete("content-length");
  return new Request(request.url, { method: "POST", headers, body });
}
