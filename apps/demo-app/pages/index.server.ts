import { defineHandler, type InferProps } from "void";
import { createKit } from "@kiffcollective/bouncer-kit";

export type Props = InferProps<typeof loader>;

// M0: proves the workspace import of `kit` works in a deployed Worker. The real auth
// server URL comes from env.ts in M2.
export const loader = defineHandler((c) => {
  const origin = new URL(c.req.url).origin;
  const kit = createKit({ authUrl: origin, issuer: `${origin}/api/auth`, audience: origin });
  return { authUrl: kit.config.authUrl.href };
});
