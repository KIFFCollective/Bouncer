import { defineEnv, string, url } from "void/env";

// Production values: `void secret put <NAME>` in apps/billing-server. Local values: `.env`.
export default defineEnv({
  /** Base URL of the auth server, for example `https://auth.company.com`. Locally `http://localhost:5180`. */
  BOUNCER_AUTH_URL: url(),
  /**
   * This server's own origin, used as its token audience. It must also be listed in the
   * auth server's `AUTH_OAUTH_RESOURCES`. Locally `http://localhost:5183`.
   */
  BOUNCER_APP_URL: url(),
  /**
   * Auth server user ids, separated by commas, of the people who may assign plans and
   * adjust balances. Nobody when unset. The operator page shows a signed-in user's id.
   */
  BILLING_OPERATOR_IDS: string().optional(),
});
