import { defineAuth } from "void/auth";
import { buildAuthOptions } from "./server/auth-options.ts";

// `void db generate` loads this file with Node, so local imports keep their `.ts`
// extension (TECH_STACK trap 9.3). The configuration itself lives in server/auth-options.ts.
export default defineAuth(({ defaults, env, request }) => buildAuthOptions(defaults, env, request));
