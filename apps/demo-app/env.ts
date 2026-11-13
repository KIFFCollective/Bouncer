import { defineEnv, url } from "void/env";

// Production values: `void secret put <NAME>` in apps/demo-app. Local values: `.env`.
export default defineEnv({
  /** Base URL of the auth server, for example `https://auth.kiff.website`. Locally `http://localhost:5180`. */
  BOUNCER_AUTH_URL: url(),
  /** This app's own origin, used as its token audience. Locally `http://localhost:5181`. */
  BOUNCER_APP_URL: url(),
});
