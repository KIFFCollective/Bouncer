import { defineAuth } from "void/auth";
import { buildAuthOptions } from "./server/auth-options.ts";

// `void db generate` loads this file with Node, so local imports keep their `.ts`
// extension (TECH_STACK trap 9.3). The configuration itself lives in server/auth-options.ts.
//
// Void 1.17+ no longer passes `request` to the auth config function (void prepare runs
// without an HTTP request).  Use `origin` for the site address; per-request values are
// read inside Better Auth hooks via `context.request` / `context.headers`.
export default defineAuth(({ defaults, env, origin }) => buildAuthOptions(defaults, env, origin));
